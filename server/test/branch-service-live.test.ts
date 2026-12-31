import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { currentUser, userContext } from "../lib/current-user";
import { resources, transactions } from "../lib/store";
import branch from "../services/branch";

const call = async (path: string, method = "PUT", payload: unknown = {}) => {
	const url = new URL(`http://localhost/branch-service/api${path}`);
	const response = await branch.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};
const dataset = resources.find((resource) => resource.type === "dataset") ?? resources[0];
const create = async (extra: Record<string, unknown> = {}) => (await call("/branch/create", "POST", { name: `live-${crypto.randomUUID()}`, ...extra })).data.branchRecord;

test("branch updates, flags, parents, dataset branch lookup and versions read actual state", async () => {
	const parent = await create();
	const child = await create({ parentBranchRid: parent.rid, resourceRids: [dataset.rid] });
	const updated = await call(`/branch/update/${child.rid}`, "PUT", { displayName: "Release candidate", description: "Changes" });
	expect(updated.status).toBe(200);
	expect((await call(`/branch/load/${child.rid}`)).data.branchRecord.description).toBe("Changes");
	for (const [path, flag, value] of [
		[`/branch/mark-inactive/${child.rid}`, "active", false],
		[`/branch/mark-active/${child.rid}`, "active", true],
		[`/branch/mark-data-can-be-deleted/${child.rid}`, "dataCanBeDeleted", true],
	] as const) {
		const result = await call(path);
		expect(result.status).toBe(200);
		expect(result.data.branchRecord[flag]).toBe(value);
		expect((await call(`/branch/load/${child.rid}`)).data.branchRecord[flag]).toBe(value);
	}
	const parents = await call("/branch/branch-parent-rids", "PUT", { branchRids: [child.rid, parent.rid, "missing"] });
	expect(parents.data.branchParentRids).toEqual({ [child.rid]: parent.rid, [parent.rid]: null });
	const lookup = await call(`/branch/branch-from-dataset-branch-id/${child.name}`, "GET");
	expect(lookup).toEqual({ status: 200, data: { branchRid: child.rid } });
	expect((await call(`/branch/branch-from-dataset-branch-id/${parent.name}`, "GET")).data.branchRid).toBe(parent.rid);
	expect((await call("/branch/branch-from-dataset-branch-id/missing", "GET")).data).toEqual({});
	expect((await call(`/branch/branch-from-dataset-branch-id-for-user/${child.name}`, "GET")).data.branchRid).toBe(child.rid);
	expect((await call("/branch/branch-from-dataset-branch-id-for-user/missing", "GET")).data).toEqual({});
	const other = { ...currentUser(), id: "another-user" };
	const hidden = await userContext.run(other, () => call(`/branch/branch-from-dataset-branch-id-for-user/${child.name}`, "GET"));
	expect(hidden.data).toEqual({});
	const versions = await call(`/branch/branch-versions/${child.rid}`);
	const head = transactions.findLast((txn) => txn.datasetRid === dataset.rid && txn.branchId === "master" && txn.status === "COMMITTED");
	expect(versions.data.versions[dataset.rid]).toBe(head?.rid ?? dataset.updatedAt);
	const parameters = await call(`/branch/compute-deployment-parameters/${child.rid}`);
	expect(parameters.data.parameters.targetBranchName).toBe(parent.name);
	expect(parameters.data.parameters.versions).toEqual(versions.data.versions);
	expect(parameters.data.resourceRids).toEqual([dataset.rid]);
	const backend = await call("/branch/backend-information", "GET");
	const saved0 = await kvGet<{ branches: unknown[] }>("branch-service", "state");
	expect(backend.data.branchCount).toBe(saved0?.branches.length ?? 0);
	expect(backend.data.supportedResourceTypes).toEqual([...new Set(resources.map((r) => r.type))].sort());
	const batch = await call("/resources/batch/branches-by-name", "POST", { rids: [dataset.rid], names: [child.name, "missing"] });
	expect(batch.status).toBe(200);
	expect(batch.data.branchesByName[0].branchesByName[child.name][0].branch.rid).toBe(child.rid);
	expect(batch.data.branchesByName[0].branchesByName.missing).toEqual([]);
	const saved = await kvGet<{ branches: Array<{ rid: string; active: boolean; dataCanBeDeleted: boolean }> }>("branch-service", "state");
	expect(saved?.branches.find((b) => b.rid === child.rid)).toMatchObject({ active: true, dataCanBeDeleted: true });
});

test("resource validation changes with resource existence, branch membership and names", async () => {
	const child = await create({ resourceRids: [dataset.rid] });
	for (const resourceRid of [dataset.rid, "missing"]) {
		const result = await call("/branch/validate-resource", "PUT", { resourceRid });
		expect(result.status).toBe(200);
		expect(result.data.valid).toBe(resourceRid === dataset.rid);
	}
	const createValid = await call("/branch/validate-create-branch-with-resources", "PUT", { name: `valid-${crypto.randomUUID()}`, resourceRids: [dataset.rid] });
	expect(createValid.data).toEqual({ valid: true, errors: [] });
	expect((await call("/branch/validate-create-branch-with-resources", "PUT", { name: child.name, resourceRids: ["missing"] })).data.errors).toHaveLength(2);
	const add = { branchRid: child.rid, resourceRids: [dataset.rid] };
	expect((await call("/branch/validate-add-resources-to-branch", "PUT", add)).data.valid).toBe(true);
	expect((await call("/branch/validate-add-resources-to-branch", "PUT", { ...add, resourceRids: ["missing"] })).data.valid).toBe(false);
	expect((await call("/branch/validate-can-remove-resources-from-branch", "PUT", add)).data.valid).toBe(true);
	await call("/branch/remove-resources", "PUT", add);
	expect((await call("/branch/validate-can-remove-resources-from-branch", "PUT", add)).data.valid).toBe(false);
});

test("proposal updates, deployability, preview and abort drive persisted deployment transitions", async () => {
	const child = await create({ resourceRids: [dataset.rid] });
	const proposal = (await call("/branch/proposal/create", "POST", { branchRid: child.rid, title: "Initial" })).data.proposal;
	const updated = await call(`/branch/proposal/update-v2/${proposal.rid}`, "PUT", { title: "Ready", description: "Ship" });
	expect(updated.data.proposal.title).toBe("Ready");
	const batch = await call("/branch/proposal/batch-get", "PUT", { proposalRids: [proposal.rid, "missing"] });
	expect(Object.keys(batch.data.proposals)).toEqual([proposal.rid]);
	expect(batch.data.proposals[proposal.rid].description).toBe("Ship");
	const check = () => call(`/branch/check-deployable/branch/${child.rid}/proposal/${proposal.rid}`);
	const checkV2 = () => call(`/branch/check-deployable-v2/branch/${child.rid}/proposal/${proposal.rid}`);
	for (const run of [check, checkV2]) {
		const result = await run();
		expect(result.status).toBe(200);
		expect(result.data.deployable).toBe(true);
	}
	expect((await call(`/branch/check-deployable/branch/${child.rid}/proposal/missing`)).data.deployable).toBe(false);
	expect((await call(`/branch/check-deployable-v2/branch/${child.rid}/proposal/missing`)).data.deployable).toBe(false);
	expect((await call(`/branch/check-previewable/branch/${child.rid}`)).data.previewable).toBe(true);
	const pending = await call(`/branch/deploy-proposal/branch/${child.rid}/proposal/${proposal.rid}`, "POST", { defer: true });
	expect(pending.status).toBe(200);
	expect(pending.data.deploymentRecord.status).toBe("PENDING");
	const aborted = await call("/branch/abort-deployment", "PUT", { deploymentRid: pending.data.deploymentRid });
	expect(aborted.status).toBe(200);
	expect(aborted.data.deploymentRecord.status).toBe("ABORTED");
	expect((await call("/branch/deployment-record", "PUT", { deploymentRid: pending.data.deploymentRid })).data.deploymentRecord.finishedAt).not.toBeNull();
	expect((await call("/branch/abort-deployment", "PUT", { deploymentRid: pending.data.deploymentRid })).status).toBe(409);
	const deployed = await call(`/branch/deploy-proposal/branch/${child.rid}/proposal/${proposal.rid}`, "POST");
	expect(deployed.status).toBe(200);
	expect(deployed.data.deploymentRecord.status).toBe("SUCCEEDED");
	expect((await call(`/branch/check-previewable/branch/${child.rid}`)).data.previewable).toBe(false);
	for (const run of [check, checkV2]) {
		const result = await run();
		expect(result.status).toBe(200);
		expect(result.data.deployable).toBe(false);
	}
	const saved = await kvGet<{ deployments: Array<{ rid: string; status: string }> }>("branch-service", "state");
	expect(saved?.deployments.find((d) => d.rid === pending.data.deploymentRid)?.status).toBe("ABORTED");
});
