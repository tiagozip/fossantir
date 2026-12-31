import { expect, test } from "bun:test";
import { join } from "node:path";
import { encodePng } from "../lib/raster";
import { call } from "./mio-binary-fixture";

const fakeTesseract = join(import.meta.dir, "fixtures", "fake-tesseract.ts");

const page = (width: number, height: number, boxes: Array<[number, number, number, number]>) => {
	const rgba = new Uint8Array(width * height * 4).fill(255);
	for (const [left, top, w, h] of boxes)
		for (let y = top; y < top + h; y++)
			for (let x = left; x < left + w; x++) rgba.set([0, 0, 0, 255], (y * width + x) * 4);
	return encodePng(rgba, width, height);
};

const withFakeOcr = async (run: () => Promise<void>) => {
	const previous = process.env.FOSSANTIR_TESSERACT;
	process.env.FOSSANTIR_TESSERACT = fakeTesseract;
	try {
		await run();
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_TESSERACT;
		else process.env.FOSSANTIR_TESSERACT = previous;
	}
};

test("v2 text and layout run the ocr engine over the stored item pixels", () =>
	withFakeOcr(async () => {
		const created = await call("/media-set", "POST", {
			name: `ocr-${crypto.randomUUID()}`,
			parentRid: "ri.compass.main.folder.root",
			mediaSchema: { type: "imagery", imagery: { format: { type: "png", png: {} } } },
		});
		expect(created.status).toBe(200);
		const set = (await created.json()).mediaSetRid as string;
		const upload = async (path: string, bytes: Uint8Array) => {
			const response = await call(`/media-set/${set}/items?mediaItemPath=${path}`, "PUT", bytes);
			expect(response.status).toBe(200);
			return (await response.json()).mediaItemRid as string;
		};
		const twoLines = await upload("lines.png", page(64, 40, [[4, 5, 10, 6], [20, 5, 12, 6], [8, 25, 30, 8]]));
		const text = await call(`/image-set/${set}/items/${twoLines}/v2/text`, "PUT", { config: { languages: ["en"] } });
		expect(text.status).toBe(200);
		expect((await text.json()).pages).toEqual([{ page: 0, text: "W11 W12\nW21" }]);
		const layout = await call(`/image-set/${set}/items/${twoLines}/v2/layout`, "PUT", { config: { languages: ["eng"] } });
		expect(layout.status).toBe(200);
		const [blocks] = (await layout.json()).pages;
		expect(blocks).toHaveLength(2);
		expect(blocks[0].geometry.boundingBox).toEqual({ left: 4, top: 5, width: 28, height: 6 });
		expect(blocks[1].geometry.boundingBox).toEqual({ left: 8, top: 25, width: 30, height: 8 });
		expect(blocks[0].confidence).toBeCloseTo(0.925);
		expect(blocks[1].text.text).toBe("W21");
		const oneLine = await upload("one.png", page(32, 16, [[2, 2, 20, 4]]));
		const single = await call(`/image-set/${set}/items/${oneLine}/v2/layout`, "PUT", {});
		expect((await single.json()).pages[0].map((block: { geometry: { boundingBox: unknown } }) => block.geometry.boundingBox)).toEqual([{ left: 2, top: 2, width: 20, height: 4 }]);
		const blank = await upload("blank.png", page(16, 16, []));
		expect((await (await call(`/image-set/${set}/items/${blank}/v2/text`, "PUT", {})).json()).pages).toEqual([{ page: 0, text: "" }]);
		expect((await (await call(`/image-set/${set}/items/${blank}/v2/layout`, "PUT", {})).json()).pages).toEqual([[]]);
		const invalid = await call(`/image-set/${set}/items/${twoLines}/v2/text`, "PUT", { config: { languages: ["../eng"] } });
		expect(invalid.status).toBe(400);
		expect((await invalid.json()).errorName).toBe("BinaryImageSetService:InvalidOcrLanguages");
		const missingLanguage = await call(`/image-set/${set}/items/${twoLines}/v2/layout`, "PUT", { config: { languages: ["zz"] } });
		expect(missingLanguage.status).toBe(503);
	}));
