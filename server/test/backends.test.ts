import { expect, test } from "bun:test";
import { kvGet } from "../db";
import backends from "../services/backends";

const call = async (rid: string, data: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api/backends/${rid}/convert`);
	const response = await backends.handle({ req: new Request(url, { method: "PUT" }), url, path: url.pathname, method: "PUT", body: async () => data });
	if (!response) throw new Error("unhandled backend conversion");
	return response;
};

test("backend conversion preserves graph and changes runtime settings", async () => {
	const rid = `ri.eddie.main.pipeline.${crypto.randomUUID()}`;
	const snapshot = { nodes: [{ id: "source" }], backendSettings: { computeProfile: "small", backend: "Spark" }, streaming: false };
	const result = await (await call(rid, { snapshot, fromBackend: "Spark", toBackend: "DataFusion" })).json();
	expect(result.snapshot.nodes).toEqual(snapshot.nodes);
	expect(result.snapshot.backendSettings).toEqual({ computeProfile: "small", backend: "DataFusion" });
	expect(result.snapshot.streaming).toBeUndefined();
	expect(snapshot.backendSettings.backend).toBe("Spark");
	expect((await kvGet<any>("pipeline-backend-conversions", rid)).snapshot).toEqual(result.snapshot);
	const flink = await (await call(rid, { snapshot, fromBackend: "Spark", toBackend: "Flink" })).json();
	expect(flink.snapshot.streaming).toBe(true);
	expect((await call(rid, { snapshot, fromBackend: "Spark", toBackend: "unknown" })).status).toBe(400);
});
