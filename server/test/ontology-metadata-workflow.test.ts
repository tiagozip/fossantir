import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

const call = async (path: string, input: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, {
		method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

beforeAll(async () => {
	await loadServices();
});

test("ontology workflow pages include only matching Taurus definitions", async () => {
	const ontologyRid = `ri.ontology.main.ontology.${crypto.randomUUID()}`;
	const ontologyVersion = "ri.ontology.main.ontology-version.example";
	const create = (displayName: string, version = ontologyVersion, ontology = ontologyRid) => call("/taurus/api/workflow", { ontologyRid: ontology, ontologyVersion: version, displayName });
	const first = await create("First rule");
	const second = await create("Second rule");
	await create("Other version", "different-version");
	await create("Other ontology", ontologyVersion, `ri.ontology.main.ontology.${crypto.randomUUID()}`);
	const path = `/ontology-metadata/api/workflow/ontology/load/${ontologyRid}/${ontologyVersion}/loadAllWorkflowsFromOntology`;
	const page = await call(path, { pageSize: 1 });
	const next = await call(path, { pageSize: 1, pageToken: page.nextPageToken });
	const combined = { ...page.workflows, ...next.workflows };
	expect(Object.keys(combined).sort()).toEqual([first.workflowRid, second.workflowRid].sort());
	expect(combined[first.workflowRid]).toMatchObject({ displayName: "First rule", workflowArchetypeReference: { workflowArchetypeId: "taurusWorkflowArchetype" } });
	expect(next.nextPageToken).toBeNull();
	const fullPage = await call(path, { pageSize: 100 });
	expect(fullPage.workflows).toEqual(combined);
	const empty = await call(`/ontology-metadata/api/workflow/ontology/load/${ontologyRid}/unknown-version/loadAllWorkflowsFromOntology`, {});
	expect(empty.workflows).toEqual({});
});
