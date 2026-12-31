import { afterAll, beforeAll, expect, test } from "bun:test";
import googleTiles from "../services/google-tiles";

const tile = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const log: string[] = [];
let sessions = 0;
let upstream: ReturnType<typeof Bun.serve>;

beforeAll(() => {
	upstream = Bun.serve({
		port: 0,
		fetch(req) {
			const url = new URL(req.url);
			log.push(
				`${req.method} ${url.pathname} ${url.searchParams.get("session")}`,
			);
			if (url.pathname === "/v1/createSession")
				return Response.json({
					session: `tok${++sessions}`,
					expiry: String(Math.floor(Date.now() / 1000) + 3600),
					imageFormat: "png",
				});
			if (url.pathname.startsWith("/v1/2dtiles/")) {
				if (url.searchParams.get("session") === "tok1")
					return new Response("expired", { status: 400 });
				return new Response(tile);
			}
			return new Response("nf", { status: 404 });
		},
	});
	process.env.FOSSANTIR_GOOGLE_MAPS_KEY = "secret-test-key";
	process.env.FOSSANTIR_GOOGLE_TILES_BASE = `http://localhost:${upstream.port}`;
});

afterAll(() => {
	upstream.stop(true);
	delete process.env.FOSSANTIR_GOOGLE_MAPS_KEY;
	delete process.env.FOSSANTIR_GOOGLE_TILES_BASE;
});

const call = (path: string) => {
	const url = new URL(`http://localhost/fossantir/tiles/google${path}`);
	return googleTiles.handle({
		url,
		path: url.pathname,
		method: "GET",
		req: new Request(url),
		body: async () => undefined,
	});
};

test("tiles are proxied with a refreshed session and never expose the key", async () => {
	const z = String(20 + Math.floor(Math.random() * 1000));
	const response = await call(`/satellite/${z}/1/1`);
	expect(response?.status).toBe(200);
	expect(response?.headers.get("content-type")).toBe("image/png");
	expect(new Uint8Array(await (response as Response).arrayBuffer())).toEqual(
		tile,
	);
	expect(log.filter((line) => line.includes("createSession")).length).toBe(2);
	expect(JSON.stringify([...(response?.headers ?? [])])).not.toContain(
		"secret-test-key",
	);
	const again = await call(`/satellite/${z}/1/1`);
	expect(again?.status).toBe(200);
	expect(log.filter((line) => line.includes("2dtiles")).length).toBe(3);
});

test("unknown paths return 404", async () => {
	expect((await call("/nope"))?.status).toBe(404);
});
