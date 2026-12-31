import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { decodeRaster } from "../lib/raster";
import { call, fixture } from "./mio-binary-fixture";

const { set, item, bytes } = await fixture();
const base = `/media-set/${set}`;
const itemPath = `${base}/items/${item}`;
const image = (width: number, height: number) => ({
	type: "image",
	image: { encoding: { type: "png", png: {} }, operations: [{ type: "resize", resize: { width, height } }] },
});

const size = async (response: Response, width: number, height: number) => {
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toBe("image/png");
	const raster = decodeRaster(new Uint8Array(await response.arrayBuffer()));
	expect(raster).toMatchObject({ width, height });
};

test("reads the same uploaded bytes by rid and encoded path", async () => {
	for (const path of [itemPath, `${base}/items-by-path/folder%2Fimage.png`]) {
		const response = await call(path);
		expect(response.status).toBe(200);
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
	}
	expect((await call(`${base}/items-by-path/folder%2Fabsent.png`)).status).toBe(404);
	const stored = await kvGet<{ base64: string }>("mio-items", `${set}/${item}`);
	expect(stored?.base64).toBe(Buffer.from(bytes).toString("base64"));
});

test("reads original bytes and the configured access pattern", async () => {
	const original = await call(`/media-set/${set}/items/${item}/original-file`);
	expect(original.status).toBe(200);
	expect(new Uint8Array(await original.arrayBuffer())).toEqual(bytes);
	await size(await call(`/media-set/${set}/items/${item}/access-patterns/small/small.png`), 8, 4);
	expect((await call(`/media-set/${set}/items/${item}/access-patterns/small/missing.png`)).status).toBe(404);
});

test("executes both transform contracts against the uploaded item", async () => {
	await size(await call(`/media-set/${set}/items/${item}/transform`, "POST", { transformation: image(24, 12) }), 24, 12);
	await size(await call(`${itemPath}/transformV2`, "POST", { transformations: [{ transformation: image(16, 8), outputPath: "" }] }), 16, 8);
});

test("selects the requested output from transformed access patterns", async () => {
	const path = `${base}/transformed-items/${item}/access-patterns/_PREVIEW`;
	const payload = { transformations: [
		{ transformation: image(12, 6), outputPath: "other.png" },
		{ transformation: image(28, 14), outputPath: "dir/selected.png" },
		{ transformation: image(10, 5), outputPath: "" },
	] };
	await size(await call(`/media-set/${set}/transformed-items/${item}/access-patterns/_PREVIEW/dir%2Fselected.png`, "POST", payload), 28, 14);
	await size(await call(`${path}/`, "POST", payload), 10, 5);
	expect((await call(`${path}/missing.png`, "POST", payload)).status).toBe(404);
});
