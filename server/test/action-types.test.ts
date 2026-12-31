import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, value: unknown, method = "POST") => {
	const url = new URL(`http://localhost/ontology-metadata/api${path}`);
	const result = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(value),
	}), url, url.pathname);
	if (!result?.ok) throw new Error(`${method} ${path}: ${await result?.text()}`);
	return result.json();
};

test("action type discovery and metadata use the persisted ontology definition", async () => {
	const ontology = "ri.ontology.main.ontology.fossantir";
	const apiName = `contract-${crypto.randomUUID()}`;
	const created = await call(`/actions/types/modify?ontologyRid=${ontology}`, { actionTypesToCreate: { contract: { apiName } } });
	const rid = created.createdActionTypeRids.contract;
	expect(rid).toMatch(/^ri\.actions\.main\.action-type\./);
	expect(JSON.stringify(await kvGet("fossantir", "ontology-changes"))).toContain(apiName);
	const loaded = await call("/actions/types/load", { actionTypes: [rid] });
	expect(Object.keys(loaded.actionTypes)).toEqual([rid]);
	expect(loaded.actionTypes[rid].metadata.apiName).toBe(apiName);
	expect((await call("/actions/types/load", { actionTypeRids: [] })).actionTypes).toEqual({});
	for (const path of ["/actions/types/load/all", `/actions/types/load/all/${ontology}`]) {
		const result = await call(path, {});
		expect(result.actionTypes[rid].metadata.apiName).toBe(apiName);
	}
	const listPath = `/actions/types/load/all/${ontology}/${created.ontologyVersion}`;
	const all = await call(listPath, {});
	const page = await call(listPath, { pageSize: 1 });
	expect(page.actionTypeList).toEqual(all.actionTypeList.slice(0, 1));
	expect(page.nextPageToken).toBe("1");
	const limited = await call(listPath, { pageSizeLimit: 1 });
	expect(limited.actionTypes).toHaveLength(1);
	expect(limited.nextPageToken).toBe("1");
	const pagedType = (result: { actionTypes: { metadata: { rid: string; apiName: string } }[] }) => result.actionTypes.find(({ metadata }) => metadata.rid === rid)?.metadata;
	expect(pagedType(all)?.apiName).toBe(apiName);
	const remaining = await call(listPath, { pageSize: all.actionTypeList.length, pageToken: page.nextPageToken });
	expect(remaining.actionTypeList).toEqual(all.actionTypeList.slice(1));
	expect(remaining.nextPageToken).toBeNull();
	const versioned = await call("/actions/types/load/versioned", {
		actionTypes: [{ rid, version: "999" }, { rid, version: "0.0.1" }],
	});
	expect(versioned.actionTypes).toEqual([null, expect.objectContaining({
		metadata: expect.objectContaining({ rid, version: "0.0.1" }),
	})]);
	const fromOntology = await call("/actions/types/loadFromOntology", {
		actionTypes: [{ actionTypeRid: rid, ontologyRid: ontology }, { actionTypeRid: "missing", ontologyRid: ontology }],
	});
	expect(fromOntology.actionTypes).toEqual([loaded.actionTypes[rid], null]);
	const lookupByRid = await call("/actions/types/loadFromOntology", { actionTypeRids: [rid] });
	expect(lookupByRid.actionTypes).toEqual(loaded.actionTypes);
	const enriched = await call("/actions/types/load/enriched/metadata", { actionTypeRids: [rid] }, "PUT");
	expect(Object.keys(enriched.actionTypes)).toEqual([rid]);
	expect(enriched.actionTypes[rid].apiName).toBe(apiName);
	expect((await call("/actions/types/load/enriched/metadata", { actionTypeRids: [] }, "PUT")).actionTypes).toEqual({});
	const { ontologyBranchRid } = await call(`/ontology/branch/${ontology}/createBranch`, { displayName: "Action metadata draft" });
	const draft = await call("/actions/types/modify", {
		ontologyBranchRid,
		actionTypesToUpdate: { [rid]: { apiName: `${apiName}-draft` } },
	});
	const draftMetadata = await call("/actions/types/load/enriched/metadata", { actionTypeRids: [rid], ontologyBranchRid }, "PUT");
	expect(draftMetadata.actionTypes[rid].apiName).toBe(`${apiName}-draft`);
	const draftList = await call(`/actions/types/load/all/${ontology}/${draft.ontologyVersion}`, { ontologyBranchRid });
	expect(pagedType(draftList)?.apiName).toBe(`${apiName}-draft`);
	expect((await call("/actions/types/load", { actionTypeRids: [rid] })).actionTypes[rid].metadata.apiName).toBe(apiName);
	const updated = await call("/actions/types/modify", {
		actionTypesToUpdate: { [rid]: { apiName: `${apiName}-updated` } },
	});
	expect(updated.ontologyVersion).not.toBe(created.ontologyVersion);
	const revised = await call(`/actions/types/load/all/${ontology}/${updated.ontologyVersion}`, {});
	expect(pagedType(revised)?.apiName).toBe(`${apiName}-updated`);
	await call("/actions/types/modify", { actionTypesToDelete: [rid] });
	expect((await call("/actions/types/load", { actionTypes: [rid] })).actionTypes).toEqual({});
});
