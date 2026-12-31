import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
const call = async (method: string, path: string, body: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const result = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), url, url.pathname);
	if (!result) throw new Error(`unhandled ${path}`);
	return result;
};

test("register, tag, query and page ontology dependencies", async () => {
	const branch = `branch-${crypto.randomUUID()}`;
	const entity = { type: "objectType", objectType: "ri.test.object" };
	const first = { type: "versionedResource", versionedResource: { rid: "ri.test.workshop.one" } };
	const second = { type: "versionedResource", versionedResource: { rid: "ri.test.workshop.two" } };
	for (const resource of [first, second]) {
		expect((await call("PUT", "/provenance/registerDependency", { globalBranchRid: branch, taggedDependent: resource, ontologyEntity: entity })).status).toBe(204);
		expect((await call("PUT", "/provenance/tagDependent", { globalBranchRid: branch, taggedDependent: resource, tag: "release" })).status).toBe(204);
	}
	const query = { globalBranchRid: branch, ontologyEntity: entity, tag: "release", pageSize: 1 };
	const firstPage = await (await call("PUT", "/provenance/getTaggedDependentsForOntologyEntity", query)).json();
	expect(firstPage.taggedDependentPageItems).toEqual([first]);
	expect(firstPage.nextPageToken).toBe("1");
	const secondPage = await (await call("PUT", "/provenance/getTaggedDependentsForOntologyEntityIdentifier", { ...query, ontologyEntityIdentifier: entity, pageToken: "1" })).json();
	expect(secondPage.taggedDependentPageItems).toEqual([second]);
	const batch = await (await call("PUT", "/provenance/batchGetTaggedDependentsForOntologyEntityIdentifier", { globalBranchRid: branch, ontologyEntityIdentifiers: [entity, "missing"] })).json();
	expect(batch.responses[0].taggedDependentPageItems).toHaveLength(2);
	expect(batch.responses[1].taggedDependentPageItems).toEqual([]);
	for (const path of ["/provenance/getDependencyForResource", "/provenance/getDependencyForResourceV2"]) {
		const result = await (await call("PUT", path, { globalBranchRid: branch, taggedDependent: first })).json();
		expect(result.dependencies).toEqual([entity]);
	}
	const otherBranch = await (await call("PUT", "/provenance/getTaggedDependentsForOntologyEntity", { ontologyEntity: entity })).json();
	expect(otherBranch.taggedDependentPageItems).toEqual([]);
});
