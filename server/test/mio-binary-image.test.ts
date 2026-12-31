import { expect, test } from "bun:test";
import { decodeRaster, encodePng } from "../lib/raster";
import { call, fixture } from "./mio-binary-fixture";

const { set, item, rgba, width, height } = await fixture();
const base = `/image-set/${set}/items/${item}`;
const raster = async (path: string) => {
	const response = await call(path);
	expect(response.status).toBe(200);
	const result = decodeRaster(new Uint8Array(await response.arrayBuffer()));
	if (!result) throw new Error("Invalid raster");
	return result;
};

test("chips select the requested source pixels", async () => {
	const chip = await raster(`${base}/chip/10/20/16/8`);
	expect(chip).toMatchObject({ width: 16, height: 8 });
	for (let y = 0; y < 8; y++)
		for (let x = 0; x < 16; x++) {
			const at = ((20 + y) * width + 10 + x) * 4;
			expect(chip.rgba.slice((y * 16 + x) * 4, (y * 16 + x + 1) * 4)).toEqual(rgba.slice(at, at + 4));
		}
	expect((await call(`${base}/chip/-1/0/10/10`)).status).toBe(400);
});

test("preview preserves source pixels and thumbnail respects its bound", async () => {
	const preview = await raster(`/image-set/${set}/items/${item}/preview`);
	expect(preview).toMatchObject({ width, height });
	expect(preview.rgba).toEqual(rgba);
	const thumbnail = await raster(`/image-set/${set}/items/${item}/thumbnail`);
	expect(thumbnail).toMatchObject({ width: 256, height: 128 });
	expect(thumbnail.rgba[2]).toBe(90);
});

test("source tile selects its source region and pads the border transparently", async () => {
	const tile = await raster(`${base}/tile/1/1/0`);
	expect(tile).toMatchObject({ width: 256, height: 256 });
	expect(tile.rgba.slice(0, 4)).toEqual(rgba.slice(256 * 4, 257 * 4));
	expect(tile.rgba.slice(64 * 4, 65 * 4)).toEqual(new Uint8Array(4));
	expect((await call(`${base}/tile/1/-1/0`)).status).toBe(400);
});

test("local image embeddings encode normalized spatial color features", async () => {
	const response = await call(`/image-set/${set}/items/${item}/embedding/local-spatial-rgb-v1`);
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toBe("application/octet-stream");
	const view = new DataView(await response.arrayBuffer());
	expect(view.byteLength).toBe(48 * 4);
	const values = Array.from({ length: 48 }, (_, i) => view.getFloat32(i * 4, true));
	expect(Math.hypot(...values)).toBeCloseTo(1);
	expect(values[3]).toBeGreaterThan(values[0]);
	expect(values[13]).toBeGreaterThan(values[1]);
	expect(values[14]).toBeCloseTo(values[2]);
	expect((await call(`${base}/embedding/unknown-model`)).status).toBe(404);
});

const ocrExecutable = process.env.FOSSANTIR_TESSERACT || Bun.which("tesseract");
const ocrTest = ocrExecutable || process.env.FOSSANTIR_REQUIRE_OCR === "1" ? test : test.skip;
ocrTest("image text and layout run OCR on uploaded pixels", async () => {
	expect(ocrExecutable, "Install Tesseract with English data or set FOSSANTIR_TESSERACT").toBeTruthy();
	const bytes = new Uint8Array(await Bun.file(`${import.meta.dir}/fixtures/mio-ocr.png`).arrayBuffer());
	const uploaded = await call(`/media-set/${set}/items?mediaItemPath=ocr.png`, "PUT", bytes);
	const textItem = (await uploaded.json()).mediaItemRid;
	const text = await call(`/image-set/${set}/items/${textItem}/v2/text`, "PUT", { config: { languages: ["en"] } });
	expect(text.status).toBe(200);
	expect((await text.json()).pages[0].text).toBe("LOCAL IMAGE");
	const layout = await call(`/image-set/${set}/items/${textItem}/v2/layout`, "PUT", { config: { languages: ["eng"] } });
	expect(layout.status).toBe(200);
	const blocks = (await layout.json()).pages[0];
	expect(blocks[0].text.text).toBe("LOCAL IMAGE");
	expect(blocks[0].confidence).toBeGreaterThan(0.8);
	const bounds = blocks[0].geometry.boundingBox;
	expect(bounds.left).toBeGreaterThanOrEqual(15);
	expect(bounds.left).toBeLessThanOrEqual(25);
	expect(bounds.top).toBeGreaterThanOrEqual(14);
	expect(bounds.top).toBeLessThanOrEqual(23);
	expect(bounds.width).toBeGreaterThan(350);
	expect(bounds.height).toBeGreaterThan(35);
	const blankPixels = new Uint8Array(16 * 16 * 4).fill(255);
	const blankUpload = await call(`/media-set/${set}/items?mediaItemPath=blank.png`, "PUT", encodePng(blankPixels, 16, 16));
	expect(blankUpload.status).toBe(200);
	const blankItem = (await blankUpload.json()).mediaItemRid;
	const blank = await call(`/image-set/${set}/items/${blankItem}/v2/text`, "PUT", {});
	expect(blank.status).toBe(200);
	expect((await blank.json()).pages).toEqual([{ page: 0, text: "" }]);
	const blankLayout = await call(`/image-set/${set}/items/${blankItem}/v2/layout`, "PUT", {});
	expect(blankLayout.status).toBe(200);
	expect((await blankLayout.json()).pages).toEqual([[]]);
	expect((await call(`/image-set/${set}/items/${textItem}/v2/text`, "PUT", { config: { languages: ["../eng"] } })).status).toBe(400);
});
