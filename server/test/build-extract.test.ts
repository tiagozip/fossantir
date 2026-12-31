import { beforeAll, expect, test } from "bun:test";
import { previewRows } from "../lib/dataset-rows";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method = "GET", input: unknown = {}) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" || method === "HEAD" ? undefined : JSON.stringify(input),
	});
	const response = await dispatch(req, url, url.pathname);
	expect(response).toBeDefined();
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: await response.json() };
};

test("build extract registers in the shared store, runs its connector and deletes", async () => {
	const dataset = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const created = await call("/build/add-extract?branchName=master", "POST", { datasetId: dataset, sourceId: "source", extractName: "inline", extractConfig: { sourceAdapter: { type: "inline" } } });
	expect(created.status).toBe(200);
	const id = created.body;
	expect((await call(`/extract-store/extract/${id}`)).body).toMatchObject({ datasetId: dataset, sourceId: "source", extractName: "inline", branchName: "master" });
	expect((await call(`/build/trigger/${id}`, "POST")).status).toBe(400);
	await call(`/extract-store/extract/${id}/runner`, "POST", { kind: "inline-rows", mode: "snapshot", config: { rows: [{ id: 1, value: "actual" }] } });
	const run = await call(`/build/trigger/${id}?branchName=master`, "POST");
	expect(run.body.status).toBe("SUCCEEDED");
	expect(run.body.rowCount).toBe(1);
	expect((await previewRows(dataset, 10)).rows).toEqual([["1", "actual"]]);
	expect((await call(`/build/trigger/${id}?branchName=other`, "POST")).status).toBe(400);
	expect((await call(`/build/delete-extract/${id}`, "DELETE")).status).toBe(200);
	expect((await call(`/extract-store/extract/${id}`)).status).toBe(404);
	expect((await call(`/extract-store/extract/${id}/runs`)).body).toEqual([]);
	expect((await call(`/build/trigger/${id}`, "POST")).status).toBe(404);
	expect((await previewRows(dataset, 10)).rows).toEqual([["1", "actual"]]);
	expect((await call("/build/add-extract", "POST", { datasetId: dataset })).status).toBe(400);
	expect((await call("/build/delete-extract/missing", "DELETE")).status).toBe(404);
});
