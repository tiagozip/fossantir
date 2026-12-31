import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`/marketplace/api${path}`, "http://localhost");
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), url, url.pathname);
	expect(response?.status).toBe(200);
	return response!.json();
};

test("version operations share persisted draft data and evaluate discovery", async () => {
	const market = `market-${crypto.randomUUID()}`;
	const { blockSetVersionId: id } = await call("POST", `/block-sets/v2/${market}/version`, {});
	const specs = { outputSpecs: [{ id: "result", kind: "dataset" }], blocks: { source: { kind: "dataset" } } };
	await call("PUT", `/block-sets/v2/pending/version/${id}/specs`, specs);
	expect(await call("GET", `/block-sets/v2/version/${id}/specs`)).toMatchObject(specs);
	expect(await call("GET", `/block-sets/v2/pending/version/${id}/shapes/roots`)).toMatchObject({ rootShapes: { result: { kind: "dataset" } } });
	await call("PUT", `/block-sets/v3/pending/version/${id}/metadata`, { title: "draft" });
	await call("POST", "/block-sets/v3/pending/versions/metadata/batchUpdate", { updates: { [id]: { title: "updated" } } });
	expect(await call("POST", "/block-sets/v2/pending/version/metadata/batchGet", { blockSetVersionIds: [id] })).toMatchObject({ metadata: { [id]: { title: "updated" } } });
	const apis = { type: "generate", generate: { inputOverrides: { source: "sourceApi" } } };
	await call("PUT", `/block-sets/v3/pending/version/${id}/apis`, apis);
	const { loadBlockSets } = await import("../services/block-sets");
	expect((await loadBlockSets()).versions[id].apis).toEqual(apis);
	expect(await call("GET", `/block-sets/v2/version/${id}/validate`)).toEqual({ valid: true, errors: [] });
	expect(await call("GET", `/block-sets/v2/version/${id}/status`)).toMatchObject({ type: "idle" });
	const status = await call("GET", `/block-sets/v3/version/${id}/status`);
	expect(status.status.type).toBe("idle");
	expect(await call("POST", "/block-sets/v3/version/status/batchGet", { blockSetVersionIds: [id] })).toEqual({ statuses: { [id]: status } });
	for (const suffix of ["granular-statistics", "granular-statistics-v3"]) {
		expect(await call("GET", `/block-sets/version/${id}/${suffix}`)).toMatchObject({ blockCount: 1, outputShapeCount: 1 });
	}
	const discovery = await call("POST", `/block-sets/version/${id}/preview-discovery`, { resources: [{ rid: "source", kind: "dataset" }, { rid: "pipeline", kind: "pipeline", inputDatasets: ["source"] }], roots: ["pipeline"] });
	expect(discovery.manifest.blocks.map((block: { resourceRid: string }) => block.resourceRid).sort()).toEqual(["pipeline", "source"]);
});
