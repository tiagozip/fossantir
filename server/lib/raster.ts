import { spawnSync } from "node:child_process";
import { inflateSync } from "node:zlib";

export { encodePng } from "./tiles2-grid";

export type Raster = { width: number; height: number; rgba: Uint8Array };

const envPixelLimit = Number(process.env.FOSSANTIR_MAX_RASTER_PIXELS);

export const maxRasterPixels =
	Number.isFinite(envPixelLimit) && envPixelLimit > 0
		? Math.floor(envPixelLimit)
		: 1 << 26;

export const withinRasterLimit = (width: number, height: number) =>
	Number.isSafeInteger(width) &&
	Number.isSafeInteger(height) &&
	width > 0 &&
	height > 0 &&
	width * height <= maxRasterPixels;

const assertRasterLimit = (width: number, height: number) => {
	if (!withinRasterLimit(width, height))
		throw new RangeError("raster dimensions exceed the pixel limit");
};

const text = (bytes: Uint8Array, start: number, length: number) =>
	String.fromCharCode(...bytes.subarray(start, start + length));

const be16 = (bytes: Uint8Array, at: number) =>
	(bytes[at] << 8) | bytes[at + 1];

const be32 = (bytes: Uint8Array, at: number) =>
	((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;

const le16 = (bytes: Uint8Array, at: number) =>
	bytes[at] | (bytes[at + 1] << 8);

const le32 = (bytes: Uint8Array, at: number) =>
	(bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

const isPng = (bytes: Uint8Array) =>
	bytes.length > 24 &&
	bytes[0] === 137 &&
	bytes[1] === 80 &&
	bytes[2] === 78 &&
	bytes[3] === 71;

const isBmp = (bytes: Uint8Array) =>
	bytes.length > 54 && bytes[0] === 0x42 && bytes[1] === 0x4d;

const isJpeg = (bytes: Uint8Array) =>
	bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8;

const isGif = (bytes: Uint8Array) => bytes.length > 10 && text(bytes, 0, 3) === "GIF";

const isWebp = (bytes: Uint8Array) =>
	bytes.length > 30 && text(bytes, 0, 4) === "RIFF" && text(bytes, 8, 4) === "WEBP";

const tiffOrder = (bytes: Uint8Array) => {
	if (bytes.length < 8) return undefined;
	const marker = text(bytes, 0, 2);
	if (marker === "II" && le16(bytes, 2) === 42) return "le" as const;
	if (marker === "MM" && be16(bytes, 2) === 42) return "be" as const;
	return undefined;
};

const jpegSize = (bytes: Uint8Array) => {
	let at = 2;
	while (at + 9 < bytes.length) {
		if (bytes[at] !== 0xff) {
			at++;
			continue;
		}
		const marker = bytes[at + 1];
		if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			at += 2;
			continue;
		}
		const length = be16(bytes, at + 2);
		const isFrame =
			marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
		if (isFrame)
			return { width: be16(bytes, at + 7), height: be16(bytes, at + 5) };
		if (marker === 0xda) return undefined;
		at += 2 + length;
	}
	return undefined;
};

const webpSize = (bytes: Uint8Array) => {
	const format = text(bytes, 12, 4);
	if (format === "VP8 ")
		return { width: le16(bytes, 26) & 0x3fff, height: le16(bytes, 28) & 0x3fff };
	if (format === "VP8L") {
		const bits = le32(bytes, 21);
		return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
	}
	if (format === "VP8X")
		return {
			width: (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1,
			height: (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1,
		};
	return undefined;
};

const tiffSize = (bytes: Uint8Array, order: "le" | "be") => {
	const read16 = (at: number) => (order === "le" ? le16(bytes, at) : be16(bytes, at));
	const read32 = (at: number) => (order === "le" ? le32(bytes, at) : be32(bytes, at));
	const ifd = read32(4);
	if (ifd + 2 > bytes.length) return undefined;
	const count = read16(ifd);
	let width = 0;
	let height = 0;
	for (let index = 0; index < count; index++) {
		const entry = ifd + 2 + index * 12;
		if (entry + 12 > bytes.length) break;
		const tag = read16(entry);
		const type = read16(entry + 2);
		const value = type === 3 ? read16(entry + 8) : read32(entry + 8);
		if (tag === 256) width = value;
		if (tag === 257) height = value;
	}
	if (!width || !height) return undefined;
	return { width, height };
};

const pngSize = (bytes: Uint8Array) => ({
	width: be32(bytes, 16),
	height: be32(bytes, 20),
});

const bmpSize = (bytes: Uint8Array) => ({
	width: le32(bytes, 18) | 0,
	height: Math.abs(le32(bytes, 22) | 0),
});

export const rasterFormat = (bytes: Uint8Array) => {
	if (isPng(bytes)) return "png";
	if (isJpeg(bytes)) return "jpg";
	if (isGif(bytes)) return "gif";
	if (isBmp(bytes)) return "bmp";
	if (isWebp(bytes)) return "webp";
	if (tiffOrder(bytes)) return "tiff";
	return undefined;
};

export const imageDimensions = (bytes: Uint8Array) => {
	if (isPng(bytes)) return pngSize(bytes);
	if (isJpeg(bytes)) return jpegSize(bytes);
	if (isGif(bytes)) return { width: le16(bytes, 6), height: le16(bytes, 8) };
	if (isBmp(bytes)) return bmpSize(bytes);
	if (isWebp(bytes)) return webpSize(bytes);
	const order = tiffOrder(bytes);
	if (order) return tiffSize(bytes, order);
	return undefined;
};

const channelsPerColorType: Record<number, number> = {
	0: 1,
	2: 3,
	3: 1,
	4: 2,
	6: 4,
};

const unfilter = (raw: Uint8Array, stride: number, height: number, bpp: number) => {
	const out = new Uint8Array(stride * height);
	let at = 0;
	for (let row = 0; row < height; row++) {
		const filter = raw[at++];
		const line = out.subarray(row * stride, (row + 1) * stride);
		const prior = row > 0 ? out.subarray((row - 1) * stride, row * stride) : undefined;
		for (let index = 0; index < stride; index++) {
			const value = raw[at + index] ?? 0;
			const left = index >= bpp ? line[index - bpp] : 0;
			const up = prior ? prior[index] : 0;
			const upLeft = prior && index >= bpp ? prior[index - bpp] : 0;
			if (filter === 0) line[index] = value;
			else if (filter === 1) line[index] = (value + left) & 0xff;
			else if (filter === 2) line[index] = (value + up) & 0xff;
			else if (filter === 3) line[index] = (value + ((left + up) >> 1)) & 0xff;
			else if (filter === 4) {
				const estimate = left + up - upLeft;
				const dLeft = Math.abs(estimate - left);
				const dUp = Math.abs(estimate - up);
				const dUpLeft = Math.abs(estimate - upLeft);
				const nearest = dLeft <= dUp && dLeft <= dUpLeft ? left : dUp <= dUpLeft ? up : upLeft;
				line[index] = (value + nearest) & 0xff;
			} else return undefined;
		}
		at += stride;
	}
	return out;
};

const decodePng = (bytes: Uint8Array): Raster | undefined => {
	const width = be32(bytes, 16);
	const height = be32(bytes, 20);
	const bitDepth = bytes[24];
	const colorType = bytes[25];
	const interlace = bytes[28];
	if (!width || !height || interlace !== 0) return undefined;
	if (!withinRasterLimit(width, height)) return undefined;
	const channels = channelsPerColorType[colorType];
	if (!channels) return undefined;
	if (bitDepth !== 1 && bitDepth !== 2 && bitDepth !== 4 && bitDepth !== 8 && bitDepth !== 16)
		return undefined;
	const data: Uint8Array[] = [];
	let palette: Uint8Array | undefined;
	let paletteAlpha: Uint8Array | undefined;
	let at = 8;
	while (at + 8 <= bytes.length) {
		const length = be32(bytes, at);
		const type = text(bytes, at + 4, 4);
		const start = at + 8;
		if (type === "PLTE") palette = bytes.subarray(start, start + length);
		if (type === "tRNS" && colorType === 3)
			paletteAlpha = bytes.subarray(start, start + length);
		if (type === "IDAT") data.push(bytes.subarray(start, start + length));
		if (type === "IEND") break;
		at = start + length + 4;
	}
	if (data.length === 0) return undefined;
	const bitsPerPixel = channels * bitDepth;
	const stride = Math.ceil((width * bitsPerPixel) / 8);
	let raw: Uint8Array;
	try {
		raw = new Uint8Array(
			inflateSync(Buffer.concat(data.map((part) => Buffer.from(part))), {
				maxOutputLength: (stride + 1) * height,
			}),
		);
	} catch {
		return undefined;
	}
	const bpp = Math.max(1, bitsPerPixel >> 3);
	const pixels = unfilter(raw, stride, height, bpp);
	if (!pixels) return undefined;
	const rgba = new Uint8Array(width * height * 4);
	const sample = (row: number, index: number) => {
		if (bitDepth === 16) return pixels[row * stride + index * 2];
		if (bitDepth === 8) return pixels[row * stride + index];
		const bitAt = index * bitDepth;
		const byte = pixels[row * stride + (bitAt >> 3)] ?? 0;
		const shift = 8 - bitDepth - (bitAt & 7);
		const raw8 = (byte >> shift) & ((1 << bitDepth) - 1);
		return colorType === 3 ? raw8 : Math.round((raw8 * 255) / ((1 << bitDepth) - 1));
	};
	for (let row = 0; row < height; row++) {
		for (let column = 0; column < width; column++) {
			const out = (row * width + column) * 4;
			if (colorType === 3) {
				const index = sample(row, column);
				const entry = palette ? palette.subarray(index * 3, index * 3 + 3) : undefined;
				rgba[out] = entry?.[0] ?? 0;
				rgba[out + 1] = entry?.[1] ?? 0;
				rgba[out + 2] = entry?.[2] ?? 0;
				rgba[out + 3] = paletteAlpha?.[index] ?? 255;
				continue;
			}
			const base = column * channels;
			if (colorType === 0 || colorType === 4) {
				const gray = sample(row, base);
				rgba[out] = gray;
				rgba[out + 1] = gray;
				rgba[out + 2] = gray;
				rgba[out + 3] = colorType === 4 ? sample(row, base + 1) : 255;
				continue;
			}
			rgba[out] = sample(row, base);
			rgba[out + 1] = sample(row, base + 1);
			rgba[out + 2] = sample(row, base + 2);
			rgba[out + 3] = colorType === 6 ? sample(row, base + 3) : 255;
		}
	}
	return { width, height, rgba };
};

const decodeBmp = (bytes: Uint8Array): Raster | undefined => {
	const offset = le32(bytes, 10);
	const headerSize = le32(bytes, 14);
	const width = le32(bytes, 18) | 0;
	const signedHeight = le32(bytes, 22) | 0;
	const height = Math.abs(signedHeight);
	const depth = le16(bytes, 28);
	const compression = le32(bytes, 30);
	if (headerSize < 40 || width <= 0 || height <= 0) return undefined;
	if (!withinRasterLimit(width, height)) return undefined;
	if (compression !== 0 || (depth !== 24 && depth !== 32)) return undefined;
	const channels = depth / 8;
	const stride = Math.ceil((width * channels) / 4) * 4;
	if (offset + stride * height > bytes.length + stride) return undefined;
	const rgba = new Uint8Array(width * height * 4);
	for (let row = 0; row < height; row++) {
		const sourceRow = signedHeight > 0 ? height - 1 - row : row;
		for (let column = 0; column < width; column++) {
			const at = offset + sourceRow * stride + column * channels;
			const out = (row * width + column) * 4;
			rgba[out] = bytes[at + 2] ?? 0;
			rgba[out + 1] = bytes[at + 1] ?? 0;
			rgba[out + 2] = bytes[at] ?? 0;
			rgba[out + 3] = channels === 4 ? (bytes[at + 3] ?? 255) : 255;
		}
	}
	return { width, height, rgba };
};

const ffmpegDecode = (bytes: Uint8Array): Raster | undefined => {
	const size = imageDimensions(bytes);
	if (!size?.width || !size?.height) return undefined;
	if (!withinRasterLimit(size.width, size.height)) return undefined;
	const maxBuffer = size.width * size.height * 4 + 1024 * 1024;
	const result = spawnSync(
		"ffmpeg",
		[
			"-v",
			"error",
			"-i",
			"pipe:0",
			"-frames:v",
			"1",
			"-f",
			"rawvideo",
			"-pix_fmt",
			"rgba",
			"pipe:1",
		],
		{ input: Buffer.from(bytes), maxBuffer, timeout: 20_000 },
	);
	if (result.status !== 0 || result.stdout.length < size.width * size.height * 4)
		return undefined;
	return {
		width: size.width,
		height: size.height,
		rgba: new Uint8Array(
			result.stdout.buffer,
			result.stdout.byteOffset,
			size.width * size.height * 4,
		).slice(),
	};
};

export const decodeRaster = (bytes: Uint8Array): Raster | undefined => {
	if (isPng(bytes)) return decodePng(bytes);
	if (isBmp(bytes)) return decodeBmp(bytes);
	if (isJpeg(bytes) || isGif(bytes) || isWebp(bytes) || tiffOrder(bytes))
		return ffmpegDecode(bytes);
	return undefined;
};

export const resample = (source: Raster, width: number, height: number): Raster => {
	assertRasterLimit(width, height);
	const rgba = new Uint8Array(width * height * 4);
	const scaleX = source.width / width;
	const scaleY = source.height / height;
	for (let row = 0; row < height; row++) {
		const y0 = Math.min(source.height - 1, Math.floor(row * scaleY));
		const y1 = Math.min(source.height, Math.max(y0 + 1, Math.ceil((row + 1) * scaleY)));
		for (let column = 0; column < width; column++) {
			const x0 = Math.min(source.width - 1, Math.floor(column * scaleX));
			const x1 = Math.min(source.width, Math.max(x0 + 1, Math.ceil((column + 1) * scaleX)));
			let red = 0;
			let green = 0;
			let blue = 0;
			let alpha = 0;
			let count = 0;
			for (let sy = y0; sy < y1; sy++)
				for (let sx = x0; sx < x1; sx++) {
					const at = (sy * source.width + sx) * 4;
					red += source.rgba[at];
					green += source.rgba[at + 1];
					blue += source.rgba[at + 2];
					alpha += source.rgba[at + 3];
					count++;
				}
			const out = (row * width + column) * 4;
			rgba[out] = Math.round(red / count);
			rgba[out + 1] = Math.round(green / count);
			rgba[out + 2] = Math.round(blue / count);
			rgba[out + 3] = Math.round(alpha / count);
		}
	}
	return { width, height, rgba };
};

export const crop = (
	source: Raster,
	left: number,
	top: number,
	width: number,
	height: number,
): Raster => {
	const clampedWidth = Math.max(1, Math.min(width, source.width - left));
	const clampedHeight = Math.max(1, Math.min(height, source.height - top));
	const rgba = new Uint8Array(clampedWidth * clampedHeight * 4);
	for (let row = 0; row < clampedHeight; row++) {
		const sourceAt = ((top + row) * source.width + left) * 4;
		rgba.set(
			source.rgba.subarray(sourceAt, sourceAt + clampedWidth * 4),
			row * clampedWidth * 4,
		);
	}
	return { width: clampedWidth, height: clampedHeight, rgba };
};

export const rotate = (source: Raster, degrees: number): Raster => {
	const turns = (((Math.round(degrees / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
	if (turns === 0) return source;
	const flipped = turns !== 2;
	const width = flipped ? source.height : source.width;
	const height = flipped ? source.width : source.height;
	const rgba = new Uint8Array(width * height * 4);
	for (let row = 0; row < source.height; row++)
		for (let column = 0; column < source.width; column++) {
			const target =
				turns === 1
					? (column * width + (source.height - 1 - row)) * 4
					: turns === 2
						? ((source.height - 1 - row) * width + (source.width - 1 - column)) * 4
						: ((source.width - 1 - column) * width + row) * 4;
			const at = (row * source.width + column) * 4;
			rgba[target] = source.rgba[at];
			rgba[target + 1] = source.rgba[at + 1];
			rgba[target + 2] = source.rgba[at + 2];
			rgba[target + 3] = source.rgba[at + 3];
		}
	return { width, height, rgba };
};

export const fitWithin = (source: Raster, width: number, height: number) => {
	const scale = Math.min(width / source.width, height / source.height, 1);
	if (scale >= 1) return source;
	return resample(
		source,
		Math.max(1, Math.round(source.width * scale)),
		Math.max(1, Math.round(source.height * scale)),
	);
};

export const grayscale = (source: Raster): Raster => {
	const rgba = new Uint8Array(source.rgba);
	for (let at = 0; at < rgba.length; at += 4) {
		const gray = Math.round(
			0.299 * rgba[at] + 0.587 * rgba[at + 1] + 0.114 * rgba[at + 2],
		);
		rgba[at] = gray;
		rgba[at + 1] = gray;
		rgba[at + 2] = gray;
	}
	return { width: source.width, height: source.height, rgba };
};

export const binarize = (source: Raster, threshold = 128): Raster => {
	const gray = grayscale(source);
	for (let at = 0; at < gray.rgba.length; at += 4) {
		const value = gray.rgba[at] >= threshold ? 255 : 0;
		gray.rgba[at] = value;
		gray.rgba[at + 1] = value;
		gray.rgba[at + 2] = value;
	}
	return gray;
};
