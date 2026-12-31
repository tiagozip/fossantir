import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { commitToBranch } from "../lib/code-repo";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { commitCsv } from "../lib/dataset-write";
import { branches, flush, type Resource, resources, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { runPipelineBuild } from "../services/pipeline-executor";
import { registerExtract } from "../services/magritte-coordinator";
import { workbooks } from "../services/vector";

setDefaultTimeout(60000);
const suffix = crypto.randomUUID().slice(0, 8);
const shared = `ri.compass.main.folder.code-shared-${suffix}`;
const secret = `ri.compass.main.folder.code-secret-${suffix}`;
const stamp = "2026-01-01T00:00:00.000Z";
const previousEnforce = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;

const asUser = (user: { id: string; username: string }): CurrentUser => ({ ...user, displayName: user.username, email: "", isAdmin: false });

const send = (user: CurrentUser, path: string, payload: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) as Response);
};

const codeOf = async (user: CurrentUser, tableId: string, branch = "master", fallbackBranches: string[] = []) => {
	const response = await send(user, "/monocle/api/table/code2", { tableId, branch, fallbackBranches });
	expect(response.status).toBe(200);
	return response.json();
};

const add = (rid: string, type: Resource["type"], parent: string) =>
	resources.push({ rid, name: rid.slice(-30), type, parent, createdBy: owner.id, createdAt: stamp, updatedAt: stamp });

const dataset = () => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	add(rid, "dataset", shared);
	return rid;
};

const commitTransaction = (datasetRid: string, branchId: string) =>
	transactions.push({
		rid: `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`,
		datasetRid,
		branchId,
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	});

const noJobSpec = { type: "noJobSpec", noJobSpec: {} };

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = asUser(await createUser({ username: `code-owner-${suffix}`, isAdmin: false }));
	viewer = asUser(await createUser({ username: `code-viewer-${suffix}`, isAdmin: false }));
	setOrganizationMembers(createOrganization(`code-${suffix}`).rid, [owner.id, viewer.id]);
	add(shared, "compass-project", "ri.compass.main.folder.0");
	add(secret, "compass-project", "ri.compass.main.folder.0");
	state.roleGrants[shared] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	state.roleGrants[secret] = [{ role: "compass:manage", principal: { type: "USER", id: owner.id } }];
});

afterAll(() => {
	delete state.roleGrants[shared];
	delete state.roleGrants[secret];
	if (previousEnforce === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previousEnforce;
});

test("a dataset without a source is uploaded once it holds data and has no job spec before", async () => {
	const rid = dataset();
	expect(await codeOf(owner, rid)).toEqual(noJobSpec);
	commitTransaction(rid, "develop");
	expect(await codeOf(owner, rid)).toEqual(noJobSpec);
	expect(await codeOf(owner, rid, "feature", ["develop"])).toEqual({ type: "uploaded", uploaded: {} });
	const restricted = `ri.gps.main.restricted-view.${crypto.randomUUID()}`;
	add(restricted, "restricted-view", shared);
	expect(await codeOf(owner, restricted)).toEqual({ type: "restrictedView", restrictedView: {} });
});

test("a repository output reports its file, and a reader of the dataset alone does not see it", async () => {
	const rid = dataset();
	const repo = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	add(repo, "code-repository", secret);
	const source = (body: string) => `@transform_df(Output("${rid}"))\ndef compute():\n    return ${body}\n`;
	const first = await commitToBranch(repo, "master", "first", new Map([["transforms-python/src/out.py", source("1")]]));
	const expected = (branch: string, hash: string, text: string) => ({
		type: "stemmaCode",
		stemmaCode: { branch, type: "python", jobSpecLogicVersion: hash, latestCode: text, jobSpecCode: text, filePath: "transforms-python/src/out.py", codeRepoRid: repo },
	});
	expect(await codeOf(owner, rid)).toEqual(expected("master", first.hash, source("1")));
	const second = await commitToBranch(repo, "feature", "second", new Map([["transforms-python/src/out.py", source("2")]]));
	expect(await codeOf(owner, rid, "feature", ["master"])).toEqual(expected("feature", second.hash, source("2")));
	expect(await codeOf(viewer, rid)).toEqual(noJobSpec);
});

test("a pipeline output names its pipeline and current version", async () => {
	const rid = dataset();
	const created = await (await send(owner, "/eddie/api/pipelines-v2/create", { name: `code-${suffix}`, parentFolderRid: secret })).json();
	const pipelineRid = created.pipeline.rid as string;
	const push = async (snapshot: unknown) =>
		(await (await send(owner, `/eddie/api/pipelines-v2/${pipelineRid}/sandboxes/${created.initialSandbox.id}/push`, { snapshot })).json()).newVersionId as string;
	const versionId = await push({ transforms: [], targets: [{ id: "out", datasetRid: rid, input: "x" }] });
	expect(await codeOf(owner, rid)).toEqual({ type: "eddiePipeline", eddiePipeline: { pipelineRid, versionId } });
	expect(await codeOf(viewer, rid)).toEqual(noJobSpec);
	await push({ transforms: [], targets: [] });
	expect(await codeOf(owner, rid)).toEqual(noJobSpec);
});

test("a code workbook output returns the code of its node", async () => {
	const rid = dataset();
	const { workbook } = await (await send(owner, "/vector/api/workbooks", { name: `wb-${suffix}`, parentFolderRid: secret })).json();
	const { logicNode } = await (
		await send(owner, `/vector/api/workbooks/${workbook.rid}/branches/master/logicNodes`, {
			spec: { type: "code", code: { code: "select 1", language: "SQL" } },
			inputs: [],
			outputAlias: "result",
		})
	).json();
	const node = workbooks.get(workbook.rid)?.branches.get("master")?.dataNodes.get(`${logicNode.id}-data`);
	if (!node) throw new Error("the workbook has no data node");
	node.info.datasetRid = rid;
	expect(await codeOf(owner, rid)).toEqual({ type: "arrowCode", arrowCode: { branch: "master", code: "select 1", type: "SQL" } });
	expect(await codeOf(viewer, rid)).toEqual(noJobSpec);
});

test("an extract output returns the stored extract with its transaction type", async () => {
	const rid = dataset();
	const sourceRid = `ri.magritte..source.${crypto.randomUUID()}`;
	add(sourceRid, "magritte-source" as Resource["type"], secret);
	const extractRid = `ri.magritte..extract.${crypto.randomUUID()}`;
	registerExtract({
		rid: extractRid,
		name: "nightly",
		sourceRid,
		datasetRid: rid,
		tableName: "t",
		createdAt: stamp,
		runner: { kind: "inline-rows", config: { rows: [] }, mode: "append" },
	});
	expect(await codeOf(owner, rid)).toEqual({
		type: "magritteExtract",
		magritteExtract: {
			extractRid,
			storedExtract: {
				extractName: "nightly",
				sourceId: sourceRid,
				extractConfig: { sourceAdapter: { type: "inline-rows" }, outputOptions: { transactionType: "APPEND" } },
			},
		},
	});
	expect(await codeOf(viewer, rid)).toEqual(noJobSpec);
});

test("a transaction a pipeline built names the version it ran, and stays closed to a reader of the dataset alone", async () => {
	const [input, output] = [dataset(), dataset()];
	for (const datasetRid of [input, output])
		branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`, datasetRid, parentBranchId: null, createdAt: stamp });
	commitCsv(input, "master", "SNAPSHOT", "a\n1\n", [{ name: "a", type: "INTEGER", nullable: true }]);
	const created = await (await send(owner, "/eddie/api/pipelines-v2/create", { name: `built-${suffix}`, parentFolderRid: secret })).json();
	const pipelineRid = created.pipeline.rid as string;
	const push = async (id: string) =>
		(await (await send(owner, `/eddie/api/pipelines-v2/${pipelineRid}/sandboxes/${created.initialSandbox.id}/push`, { snapshot: { transforms: [], targets: [{ id, datasetRid: output, input }] } })).json()).newVersionId as string;
	const versionId = await push("first");
	const built = await userContext.run(owner, () => runPipelineBuild(output, "master"));
	expect(await push("second")).not.toBe(versionId);
	await flush();
	const codeOfBuild = async (user: CurrentUser) => (await send(user, "/monocle/api/transaction/code", { datasetRid: output, branch: "master", txnRid: built?.transactionRid })).json();
	expect(await codeOfBuild(owner)).toEqual({ type: "eddiePipeline", eddiePipeline: { pipelineRid, versionId } });
	expect(await codeOfBuild(viewer)).toEqual(noJobSpec);
});
