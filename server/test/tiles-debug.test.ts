import { afterEach, expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import aiFde from "../services/ai-fde";

const call = async (path: string, method = "GET", input: unknown = {}) => {
	const url = new URL(`/ai-fde/api${path}`, "http://localhost");
	const response = await aiFde.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};
const body = async (path: string, method = "GET", input: unknown = {}) => {
	const response = await call(path, method, input);
	expect(response.status).toBe(200);
	return response.json();
};

afterEach(() => {
	delete process.env.FOSSANTIR_TILES2_SOURCES;
});

test("tiles debug checks config, computes Web Mercator geometry and records tile load metrics", async () => {
	const gridCheck = await body("/debug/source-config-check/fossantir-grid");
	expect(gridCheck.metadata.origin).toBe("LOCAL");
	expect(gridCheck.contentCorrectness.status).toBe("PASSED");
	const badPath = await body("/debug/source-config-check/fossantir-grid?path=slippyExt.missing");
	expect(badPath.contentCorrectness.status).toBe("FAILED");
	await call("/application/configs/custom/appconfig-tiles2-mt-config/write", "PUT", {
		scope: { type: "namespace", namespace: "tiles-debug" },
		intent: { type: "updateDocument", updateDocument: "ri.appconfig..tiles2.mt.config" },
		writePayload: { content: { sources: [{ id: "mt-source", maxZoom: 8 }] }, metadata: {} },
	});
	expect((await body("/debug/source-config-check/mt-source")).metadata.origin).toBe("MT_APP_CONFIG");
	expect((await call("/debug/source-config-check/missing")).status).toBe(404);

	const london = await body("/debug/inspect-slippy-tile-coordinate/fossantir-grid?lat=51.5074&lon=-0.1278&z=5");
	expect(london.coordinate).toEqual({ z: 5, x: 15, y: 10 });
	const sydney = await body("/debug/inspect-slippy-tile-coordinate/fossantir-grid?lat=-33.8688&lon=151.2093&z=4");
	expect(sydney.coordinate).toEqual({ z: 4, x: 14, y: 9 });
	expect((await call("/debug/inspect-slippy-tile-coordinate/fossantir-grid?lat=91&lon=0&z=4")).status).toBe(400);

	const boundsOne = await body("/debug/inspect-slippy-tile-lat-lon/fossantir-grid/5/15/10");
	expect(boundsOne.bounds.southWest.lon).toBe(-11.25);
	expect(boundsOne.bounds.northEast.lon).toBe(0);
	const boundsTwo = await body("/debug/inspect-slippy-tile-lat-lon/fossantir-grid/2/3/1");
	expect(boundsTwo.bounds.southWest.lon).toBe(90);
	expect(boundsTwo.bounds.northEast.lon).toBe(180);
	expect((await call("/debug/inspect-slippy-tile-lat-lon/fossantir-grid/2/4/0")).status).toBe(400);

	const loaded = await body("/debug/inspect-slippy-tile/fossantir-grid/3/2/1");
	expect(loaded.bytes).toBeGreaterThan(100);
	expect(loaded.contentType).toBe("image/png");
	const loadedOther = await body("/debug/inspect-slippy-tile/fossantir-grid/3/1/2");
	expect(loadedOther.sha256).not.toBe(loaded.sha256);

	const gate = Promise.withResolvers<void>();
	const arrived = Promise.withResolvers<void>();
	let failNext = false;
	const upstream = Bun.serve({
		port: 0,
		fetch: async () => {
			arrived.resolve();
			await gate.promise;
			return failNext ? new Response("bad", { status: 502 }) : new Response("upstream-png", { headers: { "content-type": "image/png" } });
		},
	});
	try {
		process.env.FOSSANTIR_TILES2_SOURCES = JSON.stringify([{ id: "remote", tiles: `http://127.0.0.1:${upstream.port}/{z}/{x}/{y}.png`, maxZoom: 6 }]);
		expect((await body("/debug/source-config-check/remote")).metadata.origin).toBe("RUNTIME_CONFIG");
		const pending = call("/debug/inspect-slippy-tile/remote/2/1/1");
		await Promise.race([arrived.promise, pending.then(() => { throw new Error("tile load ended before reaching the upstream"); })]);
		const stacks = await body("/debug/parallel-stacks/json");
		expect(stacks.active.some((item: { sourceId: string }) => item.sourceId === "remote")).toBe(true);
		const graphResponse = await call("/debug/parallel-stacks/graph");
		expect(graphResponse.headers.get("content-type")).toBe("application/octet-stream");
		expect(await graphResponse.text()).toContain('"remote" -> active_');
		gate.resolve();
		expect((await (await pending).json()).bytes).toBe(12);

		failNext = true;
		expect((await call("/debug/inspect-slippy-tile/remote/2/1/2")).status).toBe(404);
		const perSource = await body("/debug/source-metrics/remote");
		expect(perSource.requests).toBe(2);
		expect(perSource.failures).toBe(1);
		expect((await body("/debug/source-metrics?failingOnly=true&summaryOnly=true")).sources).toEqual([{ sourceId: "remote", requests: 2, failures: 1 }]);
		const upstreamMetrics = await body("/debug/upstream/http/metrics");
		expect(upstreamMetrics.requests).toBe(2);
		expect(upstreamMetrics.failures).toBe(1);
	} finally {
		gate.resolve();
		upstream.stop();
	}
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("/debug/source-metrics"));
	expect(denied.status).toBe(403);
});
