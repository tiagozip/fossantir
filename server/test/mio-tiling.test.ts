import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { encodePng } from "../lib/raster";
import { login, startServer } from "./auth-server";

const BATCH_DELIMITER = "mio-tiling-batch-boundary";

const indexOfBytes = (haystack: Uint8Array, needle: Uint8Array, from: number) => {
	for (let at = from; at <= haystack.length - needle.length; at++) {
		let match = true;
		for (let index = 0; index < needle.length; index++)
			if (haystack[at + index] !== needle[index]) {
				match = false;
				break;
			}
		if (match) return at;
	}
	return -1;
};

const parseTileBatch = (bytes: Uint8Array) => {
	const ascii = new TextDecoder("ascii");
	const terminator = new Uint8Array([13, 10, 13, 10]);
	const delimiter = new TextEncoder().encode(`--${BATCH_DELIMITER}`);
	const parts: { zoom: number; x: number; y: number; bytes: Uint8Array }[] = [];
	let at = indexOfBytes(bytes, delimiter, 0);
	while (at >= 0) {
		const after = at + delimiter.length;
		if (bytes[after] === 45 && bytes[after + 1] === 45) break;
		const headerStart =
			bytes[after] === 13 && bytes[after + 1] === 10 ? after + 2 : after;
		const headerEnd = indexOfBytes(bytes, terminator, headerStart);
		if (headerEnd < 0) throw new Error("missing header terminator");
		const bodyStart = headerEnd + terminator.length;
		const next = indexOfBytes(bytes, delimiter, bodyStart);
		if (next < 0) throw new Error("missing trailing delimiter");
		const headers: Record<string, string> = {};
		for (const line of ascii.decode(bytes.subarray(headerStart, headerEnd)).split("\r\n")) {
			const colon = line.indexOf(":");
			if (colon > 0)
				headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
		}
		const location = headers["content-location"];
		if (location === undefined) throw new Error("missing Content-Location");
		const [zoom, x, y] = location.split("/").map(Number);
		const trimmed =
			next - 2 >= bodyStart && bytes[next - 2] === 13 && bytes[next - 1] === 10
				? next - 2
				: next;
		parts.push({ zoom, x, y, bytes: bytes.slice(bodyStart, trimmed) });
		at = next;
	}
	return parts;
};

const checkerboard = (width: number, height: number) => {
	const rgba = new Uint8Array(width * height * 4);
	for (let row = 0; row < height; row++)
		for (let column = 0; column < width; column++) {
			const on = ((row >> 5) + (column >> 5)) % 2 === 0;
			rgba.set(on ? [240, 80, 40, 255] : [20, 60, 180, 255], (row * width + column) * 4);
		}
	return encodePng(rgba, width, height);
};

describe("mio-tiling", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let origin: string;
	let token: string;
	let cookie: string;
	let mediaSetRid: string;
	let imageRid: string;
	let textRid: string;

	beforeAll(async () => {
		server = await startServer("fossantir_test_mio_tiling", {
			FOSSANTIR_ADMIN_USERNAME: "admin",
			FOSSANTIR_ADMIN_PASSWORD: "random12345678",
		});
		origin = server.origin;
		const auth = await login(origin, "admin", "random12345678");
		token = auth.jwt;
		cookie = auth.cookie;

		const createSet = await fetch(`${origin}/mio/api/media-set`, {
			method: "POST",
			headers: { cookie, authorization: `Bearer ${token}`, "content-type": "application/json" },
			body: JSON.stringify({
				name: "test set",
				mediaSchema: { type: "imagery", imagery: { format: { type: "png", png: {} } } },
				parentRid: "ri.compass.main.folder.root",
			}),
		});
		expect(createSet.status).toBe(200);
		mediaSetRid = (await createSet.json()).mediaSetRid;

		const upload = async (path: string, body: BodyInit, contentType: string) => {
			const response = await fetch(
				`${origin}/mio/api/media-set/${mediaSetRid}/items?mediaItemPath=${encodeURIComponent(path)}`,
				{
					method: "PUT",
					headers: { cookie, authorization: `Bearer ${token}`, "content-type": contentType },
					body,
				},
			);
			expect(response.status).toBe(200);
			return (await response.json()).mediaItemRid as string;
		};
		imageRid = await upload("scene.png", checkerboard(700, 500), "image/png");
		textRid = await upload("test.txt", "dummy", "text/plain");
	});

	afterAll(async () => {
		if (server) await server.stop();
	});

	test("renders real png tiles from a decoded raster", async () => {
		const response = await fetch(
			`${origin}/mio-tiling/api/media-set-tiling/${mediaSetRid}/items/${imageRid}/tile/0/0/0?tilingScheme=SOURCE`,
			{ headers: { cookie, authorization: `Bearer ${token}` } },
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("image/png");
		const bytes = new Uint8Array(await response.arrayBuffer());
		expect(bytes.byteLength).toBeGreaterThan(200);
		expect([...bytes.subarray(0, 4)]).toEqual([137, 80, 78, 71]);
		const width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
		const height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
		expect(width).toBe(256);
		expect(height).toBe(256);
	});

	test("renders slippy tiles for the default world extent", async () => {
		const response = await fetch(
			`${origin}/mio-tiling/api/media-set-tiling/${mediaSetRid}/items/${imageRid}/tile/1/0/0?tilingScheme=SLIPPY`,
			{ headers: { cookie, authorization: `Bearer ${token}` } },
		);
		expect(response.status).toBe(200);
		const bytes = new Uint8Array(await response.arrayBuffer());
		expect(bytes.byteLength).toBeGreaterThan(200);
	});

	test("falls back to a blank tile for undecodable media", async () => {
		const response = await fetch(
			`${origin}/mio-tiling/api/media-set-tiling/${mediaSetRid}/items/${textRid}/tile/0/0/0`,
			{ headers: { cookie, authorization: `Bearer ${token}` } },
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("image/png");
		const bytes = new Uint8Array(await response.arrayBuffer());
		expect([...bytes.subarray(0, 4)]).toEqual([137, 80, 78, 71]);
	});

	test("emits a multipart tile batch the client parser accepts", async () => {
		const response = await fetch(
			`${origin}/mio-tiling/api/media-set-tiling/${mediaSetRid}/items/${imageRid}/tile-batch?tilingScheme=SOURCE`,
			{
				method: "PUT",
				headers: { cookie, authorization: `Bearer ${token}`, "content-type": "application/json" },
				body: JSON.stringify([
					{ zoom: 0, x: 0, y: 0 },
					{ zoom: 1, x: 1, y: 0 },
					{ zoom: 9, x: 400, y: 400 },
				]),
			},
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/octet-stream");
		const parsed = parseTileBatch(new Uint8Array(await response.arrayBuffer()));
		expect(parsed.length).toBe(2);
		expect(parsed.map((part) => `${part.zoom}/${part.x}/${part.y}`)).toEqual(["0/0/0", "1/1/0"]);
		for (const part of parsed) {
			expect(part.bytes.byteLength).toBeGreaterThan(200);
			expect([...part.bytes.subarray(0, 4)]).toEqual([137, 80, 78, 71]);
		}
	});

	test("emits a terminator-only batch when nothing intersects", async () => {
		const response = await fetch(
			`${origin}/mio-tiling/api/media-set-tiling/${mediaSetRid}/items/${textRid}/tile-batch`,
			{
				method: "PUT",
				headers: { cookie, authorization: `Bearer ${token}`, "content-type": "application/json" },
				body: JSON.stringify([[0, 0, 0]]),
			},
		);
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("--mio-tiling-batch-boundary--\r\n");
	});

	test("accepts tile hints", async () => {
		const response = await fetch(
			`${origin}/mio-tiling/api/media-set-tiling/${mediaSetRid}/items/${imageRid}/tile-hint`,
			{
				method: "POST",
				headers: { cookie, authorization: `Bearer ${token}`, "content-type": "application/json" },
				body: JSON.stringify([[0, 0, 0]]),
			},
		);
		expect(response.status).toBe(204);
	});
});
