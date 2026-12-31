import { expect } from "bun:test";
import { encodePng } from "../lib/raster";
import mio from "../services/mio";

export const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost/mio/api${path}`);
	const binary = payload instanceof Uint8Array;
	const req = new Request(url, {
		method,
		headers: { "content-type": binary ? "image/png" : "application/json" },
		body: binary ? payload : payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await mio.handle({ req, url, path: url.pathname, method, body: async () => payload ?? {} });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

export const fixture = async () => {
	const created = await call("/media-set", "POST", {
		name: `binary-${crypto.randomUUID()}`,
		parentRid: "ri.compass.main.folder.root",
		mediaSchema: { type: "imagery", imagery: { format: { type: "png", png: {} } } },
		accessPatterns: {
			small: { transformations: [{ outputPath: "small.png", transformation: { type: "image", image: { operations: [{ type: "resize", resize: { width: 8, height: 4 } }] } } }] },
		},
	});
	expect(created.status).toBe(200);
	const set = (await created.json()).mediaSetRid as string;
	const width = 320;
	const height = 160;
	const rgba = new Uint8Array(width * height * 4);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++)
			rgba.set([x % 256, y, 90, 255], (y * width + x) * 4);
	const bytes = encodePng(rgba, width, height);
	const upload = await call(`/media-set/${set}/items?mediaItemPath=folder%2Fimage.png`, "PUT", bytes);
	expect(upload.status).toBe(200);
	const item = (await upload.json()).mediaItemRid as string;
	return { set, item, bytes, rgba, width, height };
};
