import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { decodeRaster, encodePng } from "../lib/raster";
import { login, startServer } from "./auth-server";

const gradient = (width: number, height: number) => {
	const rgba = new Uint8Array(width * height * 4);
	for (let row = 0; row < height; row++)
		for (let column = 0; column < width; column++)
			rgba.set(
				[(column * 255) / width, (row * 255) / height, 128, 255],
				(row * width + column) * 4,
			);
	return encodePng(rgba, width, height);
};

const pdf = (pages: number) => {
	const header = "%PDF-1.4\n";
	const info = "/Title (Quarterly Report) /Author (Ada Lovelace)\n";
	const body = `1 0 obj << /Type /Pages /Count ${pages} >> endobj\n`;
	const kids = Array.from(
		{ length: pages },
		(_, index) => `${index + 2} 0 obj << /Type /Page >> endobj\n`,
	).join("");
	return new TextEncoder().encode(header + info + body + kids + "%%EOF");
};

describe("mio processing", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let origin: string;
	let headers: Record<string, string>;
	let mediaSetRid: string;
	const rids: Record<string, string> = {};

	const upload = async (path: string, body: BodyInit, contentType: string) => {
		const response = await fetch(
			`${origin}/mio/api/media-set/${mediaSetRid}/items?mediaItemPath=${encodeURIComponent(path)}`,
			{ method: "PUT", headers: { ...headers, "content-type": contentType }, body },
		);
		expect(response.status).toBe(200);
		return (await response.json()).mediaItemRid as string;
	};

	beforeAll(async () => {
		server = await startServer("fossantir_test_mio_processing", {
			FOSSANTIR_ADMIN_USERNAME: "admin",
			FOSSANTIR_ADMIN_PASSWORD: "random12345678",
		});
		origin = server.origin;
		const auth = await login(origin, "admin", "random12345678");
		headers = {
			cookie: auth.cookie,
			authorization: `Bearer ${auth.jwt}`,
			"content-type": "application/json",
		};
		const created = await fetch(`${origin}/mio/api/media-set`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				name: "processing set",
				mediaSchema: { type: "imagery", imagery: { format: { type: "png", png: {} } } },
				parentRid: "ri.compass.main.folder.root",
			}),
		});
		mediaSetRid = (await created.json()).mediaSetRid;
		rids.image = await upload("photo.png", gradient(640, 400), "application/octet-stream");
		rids.document = await upload("report.pdf", pdf(7), "application/octet-stream");
		rids.sheet = await upload("numbers.csv", "a,b\n1,2\n", "application/octet-stream");
		rids.blob = await upload("thing.bin", new Uint8Array([1, 2, 3, 4]), "application/octet-stream");
	});

	afterAll(async () => {
		if (server) await server.stop();
	});

	const metadata = async (rid: string) => {
		const response = await fetch(
			`${origin}/mio/api/media-set/${mediaSetRid}/items/${rid}/metadata`,
			{ headers },
		);
		expect(response.status).toBe(200);
		return response.json();
	};

	test("infers imagery metadata with real dimensions", async () => {
		const value = await metadata(rids.image);
		expect(value.type).toBe("imagery");
		expect(value.imagery.dimensions).toEqual({ width: 640, height: 400 });
		expect(value.imagery.format).toEqual({ type: "png", png: {} });
		expect(value.imagery.sizeBytes).toBeGreaterThan(0);
	});

	test("infers document page count, title and author", async () => {
		const value = await metadata(rids.document);
		expect(value.type).toBe("document");
		expect(value.document.format).toEqual({ type: "pdf", pdf: {} });
		expect(value.document.pages).toBe(7);
		expect(value.document.title).toBe("Quarterly Report");
		expect(value.document.author).toBe("Ada Lovelace");
	});

	test("infers spreadsheet and untyped metadata", async () => {
		expect((await metadata(rids.sheet)).type).toBe("spreadsheet");
		const blob = await metadata(rids.blob);
		expect(blob.type).toBe("untyped");
		expect(blob.untyped.sizeBytes).toBe(4);
	});

	test("info wraps the metadata union with mime types", async () => {
		const response = await fetch(
			`${origin}/mio/api/media-set/${mediaSetRid}/items/${rids.image}/info`,
			{ headers },
		);
		const info = await response.json();
		expect(info.path).toBe("photo.png");
		expect(info.mimeType).toBe("image/png");
		expect(info.originallyUploadedFileMimeType).toBe("application/octet-stream");
		expect(info.mediaMetadata.type).toBe("imagery");
		expect(info.sizeBytes).toBeGreaterThan(0);
		expect(info.viewRid).toBe(mediaSetRid);
	});

	test("returns valid input formats for a media schema", async () => {
		const response = await fetch(`${origin}/mio/api/media-schema/valid-input-formats`, {
			method: "POST",
			headers,
			body: JSON.stringify({ type: "imagery", imagery: { format: { type: "png", png: {} } } }),
		});
		expect(response.status).toBe(200);
		const formats = await response.json();
		expect(Array.isArray(formats)).toBe(true);
		expect(formats.length).toBeGreaterThan(1);
		expect(formats.every((format: { type: string }) => format.type === "imagery")).toBe(true);
		expect(
			formats.map(
				(format: { imagery: { format: { type: string } } }) => format.imagery.format.type,
			),
		).toEqual(["png", "bmp", "jp2k", "jpg", "nitf", "tiff", "webp"]);
	});

	test("rejects a media schema without a type", async () => {
		const response = await fetch(`${origin}/mio/api/media-schema/valid-input-formats`, {
			method: "POST",
			headers,
			body: JSON.stringify({}),
		});
		expect(response.status).toBe(400);
		expect((await response.json()).errorName).toBe("MediaSchemaService:InvalidMediaSchema");
	});

	test("transformV2 resizes an image to fit a bounding box", async () => {
		const response = await fetch(
			`${origin}/mio/api/media-set/${mediaSetRid}/items/${rids.image}/transformV2`,
			{
				method: "POST",
				headers,
				body: JSON.stringify({
					transformations: [
						{
							transformation: {
								type: "image",
								image: {
									encoding: { type: "png", png: {} },
									operations: [
										{ type: "resizeToFitBoundingBox", resizeToFitBoundingBox: { width: 64, height: 64 } },
									],
								},
							},
							outputPath: "",
						},
					],
				}),
			},
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("image/png");
		const raster = decodeRaster(new Uint8Array(await response.arrayBuffer()));
		expect(raster).toBeDefined();
		expect(raster?.width).toBe(64);
		expect(raster?.height).toBe(40);
	});

	test("transformV2 crops, rotates and grayscales", async () => {
		const run = async (operations: unknown[]) => {
			const response = await fetch(
				`${origin}/mio/api/media-set/${mediaSetRid}/items/${rids.image}/transformV2`,
				{
					method: "POST",
					headers,
					body: JSON.stringify({
						transformations: [
							{
								transformation: {
									type: "image",
									image: { encoding: { type: "png", png: {} }, operations },
								},
								outputPath: "",
							},
						],
					}),
				},
			);
			expect(response.status).toBe(200);
			return decodeRaster(new Uint8Array(await response.arrayBuffer()));
		};
		const cropped = await run([
			{ type: "crop", crop: { xOffset: 10, yOffset: 20, width: 100, height: 50 } },
		]);
		expect(cropped?.width).toBe(100);
		expect(cropped?.height).toBe(50);
		const rotated = await run([{ type: "rotate", rotate: { angle: "ANGLE_90" } }]);
		expect(rotated?.width).toBe(400);
		expect(rotated?.height).toBe(640);
		const grayed = await run([{ type: "grayscale", grayscale: {} }]);
		expect(grayed).toBeDefined();
		const pixel = (grayed as { rgba: Uint8Array }).rgba;
		expect(pixel[0]).toBe(pixel[1]);
		expect(pixel[1]).toBe(pixel[2]);
	});

	test("image-set thumbnail and preview return decodable pngs", async () => {
		for (const [detail, limit] of [
			["thumbnail", 256],
			["preview", 2048],
		] as const) {
			const response = await fetch(
				`${origin}/mio/api/image-set/${mediaSetRid}/items/${rids.image}/${detail}`,
				{ headers },
			);
			expect(response.status).toBe(200);
			expect(response.headers.get("content-type")).toBe("image/png");
			const raster = decodeRaster(new Uint8Array(await response.arrayBuffer()));
			expect(raster).toBeDefined();
			expect(Math.max(raster?.width ?? 0, raster?.height ?? 0)).toBeLessThanOrEqual(limit);
		}
	});

	test("image-set chip and tile cut real pixels", async () => {
		const chip = await fetch(
			`${origin}/mio/api/image-set/${mediaSetRid}/items/${rids.image}/chip/10/10/32/16`,
			{ headers },
		);
		const chipRaster = decodeRaster(new Uint8Array(await chip.arrayBuffer()));
		expect(chipRaster?.width).toBe(32);
		expect(chipRaster?.height).toBe(16);
		const tile = await fetch(
			`${origin}/mio/api/image-set/${mediaSetRid}/items/${rids.image}/tile/1/0/0`,
			{ headers },
		);
		const tileRaster = decodeRaster(new Uint8Array(await tile.arrayBuffer()));
		expect(tileRaster?.width).toBe(256);
		expect(tileRaster?.height).toBe(256);
		expect(tileRaster?.rgba.some((channel) => channel !== 0)).toBe(true);
	});

	test("document-set thumbnail renders a page preview", async () => {
		const response = await fetch(
			`${origin}/mio/api/document-set/${mediaSetRid}/items/${rids.document}/thumbnail`,
			{ headers },
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("image/png");
		const raster = decodeRaster(new Uint8Array(await response.arrayBuffer()));
		expect(raster?.width).toBeGreaterThan(1);
		expect(raster?.height).toBeGreaterThan(1);
	});

	test("get-paths resolves stored item paths", async () => {
		const response = await fetch(
			`${origin}/mio/api/media-set/${mediaSetRid}/get-paths`,
			{
				method: "PUT",
				headers: { ...headers, "content-type": "application/json" },
				body: JSON.stringify([
					rids.image,
					rids.document,
					"ri.mio.main.media-item.absent",
				]),
			},
		);
		expect(response.status).toBe(200);
		const { paths } = await response.json();
		expect(paths[rids.image]).toBe("photo.png");
		expect(paths[rids.document]).toBe("report.pdf");
		expect(paths["ri.mio.main.media-item.absent"]).toBeUndefined();
	});
});
