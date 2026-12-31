import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
	const response = await dispatch(req, url, url.pathname);
	expect(response?.status).toBe(200);
	return response!.json();
};

test("v2 status reflects validation errors and repaired draft specs", async () => {
	const market = `ri.marketplace.main.marketplace.${crypto.randomUUID()}`;
	const { blockSetVersionId: id } = await call("POST", `/block-sets/v2/${market}/version`, {});
	await call("PUT", `/block-sets/v2/pending/version/${id}/specs`, { outputSpecs: [{ id: "duplicate" }, { id: "duplicate" }] });
	expect((await call("GET", `/block-sets/v2/version/${id}/status`)).idle.validationErrors).toEqual([{ errorLevel: "ERROR", error: { type: "duplicateOutputShapes", duplicateOutputShapes: { shapeId: "duplicate" } } }]);
	await call("PUT", `/block-sets/v2/pending/version/${id}/specs`, { outputSpecs: [{ id: "unique" }] });
	const status = await call("GET", `/block-sets/v2/version/${id}/status`);
	expect(status.idle.validationErrors).toEqual([]);
	expect(status.idle.outputSpecResults).toEqual([{ specsAndProvenance: [{ outputSpec: { id: "unique" }, provenance: [{ type: "explicit", explicit: {} }] }], result: { type: "success", success: {} } }]);
});
