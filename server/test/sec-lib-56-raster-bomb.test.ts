import { afterAll, beforeAll, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { decodeRaster, resample } from "../lib/raster";
import { login, startServer } from "./auth-server";

const be32 = (value: number) =>
	Buffer.from([
		(value >>> 24) & 255,
		(value >>> 16) & 255,
		(value >>> 8) & 255,
		value & 255,
	]);

const crc = (buffer: Buffer) => {
	let value = ~0;
	for (const byte of buffer) {
		value ^= byte;
		for (let bit = 0; bit < 8; bit++)
			value = (value >>> 1) ^ (0xedb88320 & -(value & 1));
	}
	return (~value) >>> 0;
};

const chunk = (type: string, data: Buffer) => {
	const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
	return Buffer.concat([be32(data.length), body, be32(crc(body))]);
};

const declaredPng = (width: number, height: number, rows: number) => {
	const header = Buffer.concat([
		be32(width),
		be32(height),
		Buffer.from([8, 0, 0, 0, 0]),
	]);
	const raw = Buffer.alloc((width + 1) * rows, 0);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(raw, { level: 9 })),
		chunk("IEND", Buffer.alloc(0)),
	]);
};

const smallPng = (() => {
	const width = 8;
	const height = 8;
	const raw = Buffer.alloc((width * 3 + 1) * height, 0x40);
	for (let row = 0; row < height; row++) raw[row * (width * 3 + 1)] = 0;
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk("IHDR", Buffer.concat([be32(width), be32(height), Buffer.from([8, 2, 0, 0, 0])])),
		chunk("IDAT", deflateSync(raw)),
		chunk("IEND", Buffer.alloc(0)),
	]);
})();

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let headers: Record<string, string> = {};
let mediaSetRid = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_sec_lib_56", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "random12345678",
	});
	origin = server.origin;
	const auth = await login(origin, "admin", "random12345678");
	expect(auth.response.status).toBe(200);
	const created = await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: auth.cookie },
		body: JSON.stringify({
			username: "mallory",
			displayName: "Mallory",
			password: "mallory password 1",
		}),
	});
	expect(created.status).toBe(200);
	const mallory = await login(origin, "mallory", "mallory password 1");
	expect(mallory.response.status).toBe(200);
	headers = {
		cookie: mallory.cookie,
		origin,
		"content-type": "application/json",
	};
	const set = await fetch(`${origin}/mio/api/media-set`, {
		method: "POST",
		headers,
		body: JSON.stringify({
			name: `bomb-${crypto.randomUUID()}`,
			parentRid: "ri.compass.main.folder.root",
			mediaSchema: { type: "imagery", imagery: { format: { type: "png", png: {} } } },
		}),
	});
	expect(set.status).toBe(200);
	mediaSetRid = (await set.json()).mediaSetRid;
}, 200_000);

afterAll(async () => {
	await server?.stop();
});

const upload = async (name: string, bytes: Buffer) => {
	const response = await fetch(
		`${origin}/mio/api/media-set/${mediaSetRid}/items?mediaItemPath=${encodeURIComponent(name)}`,
		{ method: "PUT", headers: { ...headers, "content-type": "image/png" }, body: bytes },
	);
	expect(response.status).toBe(200);
	return (await response.json()).mediaItemRid as string;
};

test("a declared-huge png never allocates its claimed pixels", () => {
	const bomb = declaredPng(20000, 20000, 20000);
	expect(bomb.byteLength).toBeLessThan(600_000);
	expect(decodeRaster(new Uint8Array(bomb))).toBeUndefined();
});

test("resize targets beyond the pixel limit are refused instead of allocated", () => {
	const source = decodeRaster(new Uint8Array(smallPng));
	expect(source).toBeDefined();
	expect(() => resample(source!, 20000, 20000)).toThrow(RangeError);
});

test("an ordinary user cannot make an image request allocate gigabytes", async () => {
	const payload = declaredPng(20000, 20000, 20000);
	const bomb = await upload("bomb.png", payload);
	const preview = await fetch(
		`${origin}/mio/api/image-set/${mediaSetRid}/items/${bomb}/preview`,
		{ headers },
	);
	expect(preview.status).toBe(200);
	expect((await preview.arrayBuffer()).byteLength).toBe(payload.byteLength);

	const item = await upload("tiny.png", smallPng);
	const blown = await fetch(
		`${origin}/mio/api/media-set/${mediaSetRid}/items/${item}/transformV2`,
		{
			method: "POST",
			headers,
			body: JSON.stringify({
				transformation: {
					image: {
						operations: [
							{ type: "resize", resize: { width: 20000, height: 20000 } },
						],
					},
				},
			}),
		},
	);
	expect(blown.status).toBe(400);
	expect((await blown.json()).errorCode).toBe("INVALID_ARGUMENT");

	const alive = await fetch(`${origin}/multipass/api/me`, { headers });
	expect(alive.status).toBe(200);
}, 120_000);
