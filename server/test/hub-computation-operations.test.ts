import { expect, test } from "bun:test";
import { tableFromIPC } from "apache-arrow";
import { kvSet } from "../db";
import codexHub, { codexHubProxy } from "../services/codex-hub";

const setNumber = (key: string, limit: number) => kvSet("codex-hub", key, { limit });
const instant = (seconds: number) => ({ epochSeconds: seconds, offsetNanos: 0 });
const pointSet = (values: number[]) => ({
	identifier: { id: "point-set", namespace: "com.palantir.codex.core.v2" },
	children: [],
	parameterizedConfig: { type: "numeric", numeric: { points: values.map((value, i) => ({ timestamp: instant(i + 1), value })) } },
});
const summary = (values: number[]) => ({
	identifier: { id: "statistics", namespace: "com.palantir.codex.core.v4" },
	children: [pointSet(values)],
	parameterizedConfig: { startTimestamp: instant(0), endTimestamp: instant(10), windowSize: { seconds: 10, subsecondNanos: 0 } },
});
const call = async (fullPath: string, payload?: unknown, method = "POST") => {
	const service = fullPath.startsWith("/opus-server") ? codexHubProxy : codexHub;
	const url = new URL(`http://localhost${fullPath}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error(`unhandled ${fullPath}`);
	expect(response.status).toBe(200);
	return response;
};
const body = async (fullPath: string, payload?: unknown, method = "POST") => (await call(fullPath, payload, method)).json() as Promise<any>;

test("direct and proxied computation routes evaluate blobs, batches and limits", async () => {
	expect((await body("/codex-hub/api/v1/computation/batch/blob", [summary([2, 4]), summary([9, 15])]))[0].buckets[0].mean).toBe(3);
	expect((await body("/opus-server/api/proxy/codex-hub/v1/computation/batch/blob", [summary([4, 6]), summary([8, 12])]))[1].buckets[0].mean).toBe(10);
	expect((await body("/opus-server/api/proxy/codex-hub/v1/computation/blob", summary([3, 7]))).buckets[0].mean).toBe(5);
	const nestedRequest = { type: "initial", initial: { nodes: { a: summary([4, 8]), b: summary([10, 20]), invalid: {} } } };
	const nested = await body("/codex-hub/api/v1/computation/batch/nested/blob", nestedRequest);
	expect(nested.finalResult.computedResults.a.result.buckets[0].mean).toBe(6);
	expect(nested.finalResult.computedResults.invalid.type).toBe("error");
	expect((await body("/opus-server/api/proxy/codex-hub/v1/computation/batch/nested/blob", nestedRequest)).finalResult.computedResults.b.result.buckets[0].mean).toBe(15);
	const parameterizedNode = { ...summary([]), children: [{ identifier: { id: "parameter", namespace: "com.palantir.codex.parameterization" }, children: [], parameterizedConfig: { name: "input" } }] };
	const paramRequest = { type: "initial", initial: { parameterizedNode, parameterValues: { type: "parameterSubstitutions", parameterSubstitutions: { low: { input: pointSet([1, 3]) }, high: { input: pointSet([20, 30]) } } } } };
	expect((await body("/codex-hub/api/v1/computation/batch/parameterized/blob", paramRequest)).finalResult.computedResults.low.result.buckets[0].mean).toBe(2);
	expect((await body("/opus-server/api/proxy/codex-hub/v1/computation/batch/parameterized/blob", paramRequest)).finalResult.computedResults.high.result.buckets[0].mean).toBe(25);
	expect((await body("/codex-hub/api/v1/computation/deferrable-blob", summary([1, 9]))).result.buckets[0].mean).toBe(5);
	expect((await body("/opus-server/api/proxy/codex-hub/v1/computation/deferrable-blob", summary([2, 6]))).result.buckets[0].mean).toBe(4);
	expect((await body("/codex-hub/api/v1/computation/deferrable-blob-v2", { node: summary([4, 8]) })).result.buckets[0].mean).toBe(6);
	expect((await body("/opus-server/api/proxy/codex-hub/v1/computation/deferrable-blob-v2", { node: summary([5, 9]) })).result.buckets[0].mean).toBe(7);
	expect((await body("/codex-hub/api/v1/computation/output", pointSet([3, 8]))).points.map((p: any) => p.value)).toEqual([3, 8]);
	expect((await body("/opus-server/api/proxy/codex-hub/v1/computation/output", pointSet([6, 9]))).points.map((p: any) => p.value)).toEqual([6, 9]);
	await setNumber("batch-limit", 200);
	expect((await body("/codex-hub/api/v1/computation/batch-limit", { parameterizedNode: { children: [pointSet([1]), pointSet([2])] } })).limit).toBe(100);
	expect((await body("/opus-server/api/proxy/codex-hub/v1/computation/batch-limit", { parameterizedNode: pointSet([1]) })).limit).toBe(200);
	await setNumber("batch-limit", 10000);
});

test("direct and proxied stream computations encode Arrow IPC", async () => {
	for (const path of [
		"/codex-hub/api/v1/computation/stream",
		"/codex-hub/api/v1/computation/formatted-stream",
		"/opus-server/api/proxy/codex-hub/v1/computation/stream",
		"/opus-server/api/proxy/codex-hub/v1/computation/formatted-stream",
	]) {
		const response = await call(path, { node: pointSet([5, 11]), formatSettings: { type: "arrowFormat", arrowFormat: { arrowVersion: "ARROW_1_0_0" } } });
		expect(response.headers.get("content-type")).toBe("application/octet-stream");
		const table = tableFromIPC(await response.arrayBuffer());
		expect(table.getChild("timestamp")?.toArray()).toEqual(new Float64Array([1000, 2000]));
		expect(table.getChild("value")?.toArray()).toEqual(new Float64Array([5, 11]));
	}
});

test("configuration and series resolution read persisted state", async () => {
	await setNumber("linked-object-limit", 23);
	expect((await body("/codex-hub/api/v1/computation", undefined, "GET")).emuConfiguration.linkedObjectLimit).toBe(23);
	await setNumber("linked-object-limit", 100);
	await kvSet("time-series-catalog", "series", { local: { node: pointSet([7, 13]) } });
	const series = await body("/codex-hub/api/v1/computation/resolve/series", { seriesId: "local" });
	expect(series.result.points.map((p: any) => p.value)).toEqual([7, 13]);
});
