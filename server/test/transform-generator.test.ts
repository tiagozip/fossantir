import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(path, "http://localhost");
	const request = new Request(url, { method, body: value === undefined ? undefined : JSON.stringify(value) });
	const response = await dispatch(request, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("transform generator compiles persisted workflow rules into executable pyspark", async () => {
	const source = "ri.foundry.main.dataset.flights";
	const created = await (await call("POST", "/taurus/api/workflow", {
		inputs: [source],
		outputs: [{ id: "out", datasetRid: "ri.foundry.main.dataset.airports" }],
		rules: [{ input: source, conditions: [{ column: "origin", operator: "eq", value: "DEN" }] }],
	})).json();
	const path = `/taurus/api/${encodeURIComponent(created.workflowRid)}/transform`;
	const response = await call("GET", path);
	expect(response.status).toBe(200);
	const first = await response.json();
	expect(first.codeSnippet).toContain('F.col("origin") == "DEN"');
	expect(first.codeSnippet).toContain(`inputs["${source}"]`);
	await call("PUT", `/taurus/api/workflow/${encodeURIComponent(created.workflowRid)}`, {
		inputs: [source], outputs: [], rules: [{ input: source, conditions: [{ column: "origin", operator: "ne", value: "LAX" }] }],
	});
	const second = await (await call("GET", path)).json();
	expect(second.codeSnippet).toContain('F.col("origin") != "LAX"');
	expect(second.codeSnippet).not.toBe(first.codeSnippet);
	expect((await call("GET", "/taurus/api/missing-workflow/transform")).status).toBe(404);
});
