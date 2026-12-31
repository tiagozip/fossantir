import { expect, test } from "bun:test";
import { kvGet } from "../db";
import service from "../services/speedtest";

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		body: method === "GET" ? undefined : value instanceof Uint8Array ? value : JSON.stringify(value ?? {}),
	});
	const response = await service.handle({ req, url, path: url.pathname, method, body: async () => value ?? {} });
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(200);
	return response;
};

test("speedtest transfers deterministic bytes and persists measurements", async () => {
	const initial = await (await call("GET", "/ai-fde/api/speedtest/info")).json();
	const a = await (await call("GET", "/ai-fde/api/speedtest/download?size=16&seed=2")).arrayBuffer();
	const b = await (await call("GET", "/ai-fde/api/speedtest/download?size=16&seed=3")).arrayBuffer();
	expect(a.byteLength).toBe(16);
	expect(new Uint8Array(a)).not.toEqual(new Uint8Array(b));
	expect(await (await call("GET", "/ai-fde/api/speedtest/download?size=16&seed=2")).arrayBuffer()).toEqual(a);
	await call("POST", "/ai-fde/api/speedtest/sink", new Uint8Array(a));
	await call("POST", "/ai-fde/api/speedtest/upload", new Uint8Array([1, 2, 3, 4]));
	await call("POST", "/ai-fde/api/speedtest/result", { downloadMbps: 12 });
	await call("POST", "/ai-fde/api/speedtest/browser-benchmark-result", { score: 123 });
	await call("PUT", "/ai-fde/api/speedtest/network-metrics", { latency: 7 });
	const diagnostics = await (await call("PUT", "/ai-fde/api/speedtest/remote-network-diagnostics", { host: "localhost" })).json();
	expect(diagnostics.results).toContainEqual({ latency: 7 });
	expect(await (await call("GET", "/ai-fde/api/speedtest/ping")).json()).toEqual({});
	expect((await (await call("GET", "/ai-fde/api/speedtest/info")).json()).resultsRecorded).toBe(initial.resultsRecorded + 9);
	const records = await kvGet<Array<{ kind: string; value: unknown }>>("speedtest", "results");
	expect(records).toContainEqual(expect.objectContaining({ kind: "sink", value: { size: 16 } }));
	expect(records).toContainEqual(expect.objectContaining({ kind: "upload", value: { size: 4 } }));
	expect(records).toContainEqual(expect.objectContaining({ kind: "result", value: { downloadMbps: 12 } }));
	expect(records).toContainEqual(expect.objectContaining({ kind: "browser-benchmark-result", value: { score: 123 } }));
});
