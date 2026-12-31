import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, payload: unknown = {}, method = "POST") => {
	const url = new URL(`http://localhost/ontology-metadata/api${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(payload),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("branch operations load persisted versions, proposals, markings, locks and discard conflicts", async () => {
	const global = `ri.branch.main.branch.${crypto.randomUUID()}`;
	const created = await call("/ontology/branch/ri.ontology.main.ontology.fossantir/createBranch", {
		displayName: "Operation branch", globalBranchRid: global,
	});
	const rid = created.ontologyBranchRid;
	const loaded = await call(`/ontology/branch/load/${rid}`);
	expect(loaded.ontologyBranch.displayName).toBe("Operation branch");
	expect((await call(`/ontology/branch/global/${global}`, {}, "GET")).ontologyBranchRid).toBe(rid);
	expect((await call(`/ontology/branch/global/${crypto.randomUUID()}`, {}, "GET")).ontologyBranchRid).toBeNull();
	const stored = await kvGet<{ branches: Record<string, { globalBranchRid: string }> }>("fossantir", "ontology-changes");
	expect(stored?.branches[rid].globalBranchRid).toBe(global);
	const bulk = await call("/ontology/branch/bulk-load", { ontologyBranchRids: [rid] });
	expect(Object.keys(bulk.ontologyBranches)).toEqual([rid]);
	expect((await call("/ontology/branch/load/version", { ontologyVersion: loaded.currentOntologyVersion })).rid).toBe(rid);
	const { branchOf } = await import("../lib/ontology-changes");
	const proposal = branchOf(rid)?.changeProposalTaskRid;
	expect(proposal).toBeTruthy();
	expect((await call(`/ontology/branch/load/proposalV2/${proposal}`)).rid).toBe(rid);
	await call("/ontology/branch/setBranchOrganizationMarkings", { organizationRidByOntologyBranchRid: { [rid]: "org-test" } }, "PUT");
	expect((await call(`/ontology/branch/load/${rid}/markings`)).organizationMarkings).toEqual(["org-test"]);
	await call(`/ontology/branch/setLock/${rid}`, true, "PUT");
	expect((await call(`/ontology/branch/load/${rid}`)).isLocked).toBe(true);
	await call(`/ontology/branch/setLock/${rid}`, false, "PUT");
	expect((await call(`/ontology/branch/load/${rid}`)).isLocked).toBe(false);
	const id = `branch_${crypto.randomUUID().replaceAll("-", "")}`;
	const change = { typeGroupsToCreate: { [id]: { displayMetadata: { displayName: "Group" } } } };
	await call("/ontology/v2/modify", { ...change, ontologyBranchRid: rid });
	await call("/ontology/v2/modify", change);
	const validated = await call(`/ontology/branch/${rid}/validate`);
	expect(validated.validationErrors.length).toBe(1);
	await call(`/ontology/branch/${rid}/discardChangesV2`);
	expect((await call(`/ontology/branch/${rid}/validate`)).validationErrors).toEqual([]);
	expect((await call(`/ontology/branch/load/${rid}`)).branchDetails.nonDefault.branchModificationData.affectedTypeGroups).toEqual({});
});
