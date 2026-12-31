import { crc32, deflateSync } from "node:zlib";

export const tileSize = 256;

const glyphs: Record<string, string> = {
	"0": "111101101101111",
	"1": "010110010010111",
	"2": "111001111100111",
	"3": "111001111001111",
	"4": "101101111001001",
	"5": "111100111001111",
	"6": "111100111101111",
	"7": "111001001001001",
	"8": "111101111101111",
	"9": "111101111001111",
	"/": "001001010100100",
};

const steps = [
	90, 45, 30, 15, 10, 5, 2, 1, 0.5, 0.25, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002,
	0.001, 0.0005, 0.0002, 0.0001,
];

const background = [226, 236, 244, 255];
const gridColor = [150, 170, 190, 255];
const axisColor = [60, 90, 130, 255];
const edgeColor = [190, 205, 220, 255];

const chunk = (type: string, data: Uint8Array) => {
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length, 0);
	out.write(type, 4, "ascii");
	out.set(data, 8);
	out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
	return out;
};

export const encodePng = (rgba: Uint8Array, width: number, height: number) => {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8;
	header[9] = 6;
	const stride = width * 4;
	const raw = Buffer.alloc((stride + 1) * height);
	for (let row = 0; row < height; row++)
		raw.set(
			rgba.subarray(row * stride, (row + 1) * stride),
			row * (stride + 1) + 1,
		);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(raw)),
		chunk("IEND", new Uint8Array()),
	]);
};

const tileLongitude = (z: number, x: number) => (x / 2 ** z) * 360 - 180;

const tileLatitude = (z: number, y: number) =>
	(Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

const longitudePixel = (lon: number, z: number, x: number) =>
	Math.round(((lon + 180) / 360) * 2 ** z * tileSize - x * tileSize);

const latitudePixel = (lat: number, z: number, y: number) => {
	const merc = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
	return Math.round(((1 - merc / Math.PI) / 2) * 2 ** z * tileSize - y * tileSize);
};

export const gridTile = (z: number, x: number, y: number) => {
	const pixels = new Uint8Array(tileSize * tileSize * 4);
	for (let index = 0; index < tileSize * tileSize; index++)
		pixels.set(background, index * 4);
	const set = (px: number, py: number, color: number[]) => {
		if (px < 0 || py < 0 || px >= tileSize || py >= tileSize) return;
		pixels.set(color, (py * tileSize + px) * 4);
	};

	const degreesPerPixel = 360 / (2 ** z * tileSize);
	const step = steps.find((value) => value >= degreesPerPixel * 64) ?? 0.0001;
	const west = tileLongitude(z, x);
	const east = tileLongitude(z, x + 1);
	const north = tileLatitude(z, y);
	const south = tileLatitude(z, y + 1);

	for (let lon = Math.ceil(west / step) * step; lon <= east; lon += step) {
		const px = longitudePixel(lon, z, x);
		const color = Math.abs(lon) < step / 2 ? axisColor : gridColor;
		for (let py = 0; py < tileSize; py++) set(px, py, color);
	}
	for (let lat = Math.ceil(south / step) * step; lat <= north; lat += step) {
		const py = latitudePixel(lat, z, y);
		const color = Math.abs(lat) < step / 2 ? axisColor : gridColor;
		for (let px = 0; px < tileSize; px++) set(px, py, color);
	}
	for (let index = 0; index < tileSize; index++) {
		set(index, 0, edgeColor);
		set(0, index, edgeColor);
	}

	const scale = 2;
	let cursor = 6;
	for (const character of `${z}/${x}/${y}`) {
		const glyph = glyphs[character];
		if (!glyph) continue;
		for (let cell = 0; cell < 15; cell++) {
			if (glyph[cell] !== "1") continue;
			const gx = cursor + (cell % 3) * scale;
			const gy = 6 + Math.floor(cell / 3) * scale;
			for (let dx = 0; dx < scale; dx++)
				for (let dy = 0; dy < scale; dy++) set(gx + dx, gy + dy, axisColor);
		}
		cursor += 4 * scale;
	}
	return encodePng(pixels, tileSize, tileSize);
};
