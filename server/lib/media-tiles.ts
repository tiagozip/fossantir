import { decodeRaster, encodePng, type Raster, resample } from "./raster";

export const tileSize = 256;

export const maxLevelFor = (width: number, height: number) =>
	Math.max(0, Math.ceil(Math.log2(Math.max(width, height) / tileSize)));

const blank = (() => {
	const rgba = new Uint8Array(tileSize * tileSize * 4);
	return encodePng(rgba, tileSize, tileSize);
})();

export const blankTile = () => blank;

const cache = new Map<string, { raster: Raster; levels: Map<number, Raster> }>();

export const rasterFor = (key: string, bytes: ArrayBuffer | Uint8Array) => {
	const cached = cache.get(key);
	if (cached) return cached;
	const raster = decodeRaster(
		bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
	);
	if (!raster) return undefined;
	const entry = { raster, levels: new Map<number, Raster>() };
	if (cache.size > 16) cache.clear();
	cache.set(key, entry);
	return entry;
};

export const dropRaster = (key: string) => cache.delete(key);

const levelRaster = (
	entry: { raster: Raster; levels: Map<number, Raster> },
	level: number,
) => {
	const existing = entry.levels.get(level);
	if (existing) return existing;
	const top = maxLevelFor(entry.raster.width, entry.raster.height);
	const scale = 2 ** (Math.min(level, top) - top);
	const width = Math.max(1, Math.round(entry.raster.width * scale));
	const height = Math.max(1, Math.round(entry.raster.height * scale));
	const scaled =
		width === entry.raster.width && height === entry.raster.height
			? entry.raster
			: resample(entry.raster, width, height);
	entry.levels.set(level, scaled);
	return scaled;
};

const cut = (source: Raster, left: number, top: number) => {
	const rgba = new Uint8Array(tileSize * tileSize * 4);
	for (let row = 0; row < tileSize; row++) {
		const sourceRow = top + row;
		if (sourceRow < 0 || sourceRow >= source.height) continue;
		for (let column = 0; column < tileSize; column++) {
			const sourceColumn = left + column;
			if (sourceColumn < 0 || sourceColumn >= source.width) continue;
			const at = (sourceRow * source.width + sourceColumn) * 4;
			const out = (row * tileSize + column) * 4;
			rgba[out] = source.rgba[at];
			rgba[out + 1] = source.rgba[at + 1];
			rgba[out + 2] = source.rgba[at + 2];
			rgba[out + 3] = source.rgba[at + 3];
		}
	}
	return rgba;
};

export const sourceTile = (
	entry: { raster: Raster; levels: Map<number, Raster> },
	level: number,
	x: number,
	y: number,
) => {
	const scaled = levelRaster(entry, Math.max(0, level));
	if (x * tileSize >= scaled.width || y * tileSize >= scaled.height)
		return undefined;
	return encodePng(cut(scaled, x * tileSize, y * tileSize), tileSize, tileSize);
};

const tileLongitude = (zoom: number, x: number) => (x / 2 ** zoom) * 360 - 180;

const tileLatitude = (zoom: number, y: number) =>
	(Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** zoom))) * 180) / Math.PI;

export type Extent = {
	west: number;
	south: number;
	east: number;
	north: number;
};

export const worldExtent: Extent = {
	west: -180,
	south: -85.05112878,
	east: 180,
	north: 85.05112878,
};

export const parseExtent = (value: unknown): Extent | undefined => {
	const source =
		typeof value === "string"
			? (() => {
					try {
						return JSON.parse(value);
					} catch {
						return undefined;
					}
				})()
			: value;
	if (!source || typeof source !== "object") return undefined;
	const record = source as Record<string, unknown>;
	const west = Number(record.west ?? record.minX ?? record.xmin);
	const south = Number(record.south ?? record.minY ?? record.ymin);
	const east = Number(record.east ?? record.maxX ?? record.xmax);
	const north = Number(record.north ?? record.maxY ?? record.ymax);
	if ([west, south, east, north].some((number) => !Number.isFinite(number)))
		return undefined;
	return { west, south, east, north };
};

export const slippyTile = (
	entry: { raster: Raster; levels: Map<number, Raster> },
	extent: Extent,
	zoom: number,
	x: number,
	y: number,
) => {
	const west = tileLongitude(zoom, x);
	const east = tileLongitude(zoom, x + 1);
	const north = tileLatitude(zoom, y);
	const south = tileLatitude(zoom, y + 1);
	if (west >= extent.east || east <= extent.west) return undefined;
	if (south >= extent.north || north <= extent.south) return undefined;
	const source = levelRaster(
		entry,
		Math.min(
			maxLevelFor(entry.raster.width, entry.raster.height),
			Math.max(0, zoom),
		),
	);
	const rgba = new Uint8Array(tileSize * tileSize * 4);
	const spanLongitude = extent.east - extent.west;
	const spanLatitude = extent.north - extent.south;
	for (let row = 0; row < tileSize; row++) {
		const latitude = tileLatitude(zoom, y + row / tileSize);
		const sourceRow = Math.floor(
			((extent.north - latitude) / spanLatitude) * source.height,
		);
		if (sourceRow < 0 || sourceRow >= source.height) continue;
		for (let column = 0; column < tileSize; column++) {
			const longitude = tileLongitude(zoom, x + column / tileSize);
			const sourceColumn = Math.floor(
				((longitude - extent.west) / spanLongitude) * source.width,
			);
			if (sourceColumn < 0 || sourceColumn >= source.width) continue;
			const at = (sourceRow * source.width + sourceColumn) * 4;
			const out = (row * tileSize + column) * 4;
			rgba[out] = source.rgba[at];
			rgba[out + 1] = source.rgba[at + 1];
			rgba[out + 2] = source.rgba[at + 2];
			rgba[out + 3] = source.rgba[at + 3];
		}
	}
	return encodePng(rgba, tileSize, tileSize);
};

export const BATCH_DELIMITER = "mio-tiling-batch-boundary";

export const encodeTileBatch = (
	parts: { zoom: number; x: number; y: number; bytes: Uint8Array }[],
) => {
	const chunks: Buffer[] = [];
	for (const part of parts) {
		chunks.push(
			Buffer.from(
				`--${BATCH_DELIMITER}\r\nContent-Location: ${part.zoom}/${part.x}/${part.y}\r\nContent-Type: image/png\r\nContent-Length: ${part.bytes.byteLength}\r\n\r\n`,
				"ascii",
			),
		);
		chunks.push(Buffer.from(part.bytes));
		chunks.push(Buffer.from("\r\n", "ascii"));
	}
	chunks.push(Buffer.from(`--${BATCH_DELIMITER}--\r\n`, "ascii"));
	return Buffer.concat(chunks);
};

export const coordinateOf = (value: unknown) => {
	if (Array.isArray(value) && value.length >= 3)
		return { zoom: Number(value[0]), x: Number(value[1]), y: Number(value[2]) };
	if (value && typeof value === "object") {
		const record = value as Record<string, unknown>;
		const zoom = Number(record.zoom);
		const x = Number(record.x ?? record.xParam);
		const y = Number(record.y ?? record.yParam);
		if ([zoom, x, y].every((number) => Number.isFinite(number)))
			return { zoom, x, y };
	}
	return undefined;
};
