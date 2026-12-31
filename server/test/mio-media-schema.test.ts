import { expect, test } from "bun:test";
import { call } from "./mio-binary-fixture";

const formats = async (type: string, format?: string) => {
	const response = await call("/media-schema/valid-input-formats", "POST", {
		type, [type]: format ? { format: { type: format, [format]: {} } } : {},
	});
	expect(response.status).toBe(200);
	return response.json() as Promise<({ type: string } & Record<string, { format: { type: string } }>)[]>;
};

test("input formats are derived from the schema media family", async () => {
	const images = await formats("imagery", "png");
	expect(images.map((value) => value.imagery.format.type)).toEqual(["png", "bmp", "jp2k", "jpg", "nitf", "tiff", "webp"]);
	const documents = await formats("document", "pdf");
	expect(documents.map((value) => value.document.format.type)).toEqual(["pdf", "docx", "doc", "rtf", "txt", "pptx"]);
	expect(documents.every((value) => value.type === "document")).toBe(true);
	expect(await formats("dicom")).toEqual([{ type: "dicom", dicom: {} }]);
	expect(await formats("unknown")).toEqual([]);
	expect(await formats("toString")).toEqual([]);
});

test("tiled formats respect the client compatibility map", async () => {
	expect((await formats("tiledFormat", "cog")).map((value) => value.tiledFormat.format.type)).toEqual(["cog", "tiff"]);
	expect((await formats("tiledFormat", "nitf")).map((value) => value.tiledFormat.format.type)).toEqual(["nitf"]);
	expect((await formats("tiledFormat", "pyramidalTiff")).map((value) => value.tiledFormat.format.type)).toEqual(["pyramidalTiff"]);
});

test("invalid schemas are rejected", async () => {
	const response = await call("/media-schema/valid-input-formats", "POST", {});
	expect(response.status).toBe(400);
	expect((await response.json()).errorName).toBe("MediaSchemaService:InvalidMediaSchema");
});
