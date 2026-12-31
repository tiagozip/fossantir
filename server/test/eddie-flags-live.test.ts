import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const call = async (method: string, path: string) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(new Request(url, { method }), url, url.pathname);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("pipeline feature flags are scoped and reversible", async () => {
	const rid = `ri.pipeline.main.pipeline.${crypto.randomUUID()}`;
	const prefix = `/pipeline-backend-feature-flags/${rid}`;
	expect(await call("GET", prefix)).toEqual([]);
	expect(await call("POST", `${prefix}/ONTOLOGY_SERVICE_BRANCHES/enable`)).toEqual(["ONTOLOGY_SERVICE_BRANCHES"]);
	expect(await call("GET", prefix)).toEqual(["ONTOLOGY_SERVICE_BRANCHES"]);
	expect(await call("GET", "/pipeline-backend-feature-flags/other")).toEqual([]);
	expect(await call("POST", `/pipeline-backend-feature-flags/${rid}/ONTOLOGY_SERVICE_BRANCHES/enable`)).toEqual(["ONTOLOGY_SERVICE_BRANCHES"]);
	expect(await call("POST", `/pipeline-backend-feature-flags/${rid}/ONTOLOGY_SERVICE_BRANCHES/disable`)).toEqual([]);
	expect(await call("GET", prefix)).toEqual([]);
});
