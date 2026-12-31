import { inflateSync } from "node:zlib";
import { decodeRaster, encodePng, imageDimensions, resample } from "./raster";

const validPngData = (bytes: Buffer, width: number, height: number) => {
	if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" || bytes.length < 33) return false;
	const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[bytes[25]];
	const depth = bytes[24];
	if (!channels || ![1, 2, 4, 8, 16].includes(depth) || bytes[28] !== 0) return false;
	const data: Buffer[] = [];
	let end = false;
	for (let at = 8; at + 12 <= bytes.length;) {
		const length = bytes.readUInt32BE(at);
		if (length > bytes.length - at - 12) return false;
		const type = bytes.toString("ascii", at + 4, at + 8);
		if (type === "IDAT") data.push(bytes.subarray(at + 8, at + 8 + length));
		at += length + 12;
		if (type === "IEND") { end = true; break; }
	}
	if (!end || !data.length) return false;
	const expected = (Math.ceil(width * channels * depth / 8) + 1) * height;
	try {
		return inflateSync(Buffer.concat(data), { maxOutputLength: expected }).length === expected;
	} catch {
		return false;
	}
};

export const symbolSdf = (content: string, multi: boolean) => {
	const bytes = Buffer.from(content, "base64");
	const size = imageDimensions(bytes);
	if (!size || size.width < 1 || size.height < 1 || size.width * size.height > 1_048_576 || !validPngData(bytes, size.width, size.height)) return undefined;
	const decoded = decodeRaster(bytes);
	if (!decoded) return undefined;
	const scale = Math.min(1, 128 / Math.max(size.width, size.height));
	const source = scale < 1 ? resample(decoded, Math.max(1, Math.round(size.width * scale)), Math.max(1, Math.round(size.height * scale))) : decoded;
	const { width, height } = source;
	const radius = 8;
	const rgba = new Uint8Array(width * height * 4);
	const inside = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height && source.rgba[(y * width + x) * 4 + 3] >= 128;
	const edges = Array.from({ length: height }, () => [] as { x: number; y: number; channel: number }[]);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (!inside(x, y)) continue;
			const sides = [!inside(x - 1, y), !inside(x + 1, y), !inside(x, y - 1), !inside(x, y + 1)];
			for (const [side, exposed] of sides.entries()) {
				if (!exposed) continue;
				edges[y].push({ x: x + [-0.5, 0.5, 0, 0][side], y: y + [0, 0, -0.5, 0.5][side], channel: [0, 0, 1, 2][side] });
			}
		}
	}
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const filled = inside(x, y);
			const distances = [radius ** 2, radius ** 2, radius ** 2];
			for (let row = Math.max(0, y - radius); row <= Math.min(height - 1, y + radius); row++) {
				for (const edge of edges[row]) {
					if (Math.abs(x - edge.x) > radius) continue;
					const distance = (x - edge.x) ** 2 + (y - edge.y) ** 2;
					for (let channel = 0; channel < 3; channel++) {
						if (channel !== edge.channel) distances[channel] = Math.min(distances[channel], distance);
					}
				}
			}
			const encode = (d: number) => Math.round(128 + (filled ? 1 : -1) * Math.sqrt(d) * 127 / radius);
			const at = (y * width + x) * 4;
			rgba[at] = multi ? encode(distances[0]) : 255;
			rgba[at + 1] = multi ? encode(distances[1]) : 255;
			rgba[at + 2] = multi ? encode(distances[2]) : 255;
			rgba[at + 3] = multi ? 255 : encode(Math.min(...distances));
		}
	}
	return { width, height, radius, png: encodePng(rgba, width, height) };
};
