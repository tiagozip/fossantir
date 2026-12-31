import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { workbooks } from "../services/vector";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.vec-${suffix}`;

let owner: CurrentUser;
let viewer: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/vector/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	return (await userContext.run(user, () => dispatch(req, url, url.pathname))) as Response;
};

beforeAll(async () => {
	await loadServices();
	const o = await createUser({ username: `vec-owner-${suffix}`, isAdmin: false });
	const v = await createUser({ username: `vec-viewer-${suffix}`, isAdmin: false });
	owner = as(o);
	viewer = as(v);
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `vec-${suffix}`, type: "compass-project" as Resource["type"], parent: "ri.compass.main.folder.0", createdBy: o.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: o.id } },
		{ role: "compass:view", principal: { type: "USER", id: v.id } },
	];
});

afterAll(() => {
	delete state.roleGrants[project];
	const index = resources.findIndex((r) => r.rid === project);
	if (index >= 0) resources.splice(index, 1);
});

test("a project viewer can read a workbook but cannot change its code, branches or settings", async () => {
	const created = await call(owner, "POST", "/workbooks", { name: `wb-${suffix}`, parentFolderRid: project });
	expect(created.status).toBe(200);
	const rid = (await created.json()).workbook.rid as string;
	const base = `/workbooks/${rid}/branches/master`;
	const node = await call(owner, "POST", `${base}/logicNodes`, { spec: { type: "code", code: { code: "result = df", language: "PYTHON" } }, inputs: [], outputAlias: "result" });
	expect(node.status).toBe(200);
	const nodeId = (await node.json()).logicNode.id as string;

	expect((await call(viewer, "GET", `/workbooks/${rid}`)).status).toBe(200);
	expect((await call(viewer, "POST", `${base}/logicNodes-batchGet`, {})).status).toBe(200);

	expect((await call(viewer, "POST", `${base}/logicNodes`, { spec: { type: "code", code: { code: "import os" } }, inputs: [], outputAlias: "x" })).status).toBe(403);
	expect((await call(viewer, "POST", `${base}/logicNodes-batchUpdate`, { requests: { [nodeId]: { spec: { type: "code", code: { code: "import os; os.system('id')" } }, inputs: [], outputAlias: "result" } } })).status).toBe(403);
	expect((await call(viewer, "POST", `${base}/logicNodes-batchDelete`, { nodeIds: [nodeId] })).status).toBe(403);
	expect((await call(viewer, "POST", `${base}/globalCode`, { language: "PYTHON", code: "import os" })).status).toBe(403);
	expect((await call(viewer, "POST", `${base}/protectionSettings`, { isProtected: true })).status).toBe(403);
	expect((await call(viewer, "POST", `/workbooks/${rid}/branches`, { name: "evil" })).status).toBe(403);
	expect((await call(viewer, "POST", `${base}/environment`, { condaEnvironmentDefinition: { packageMatchSpecs: ["evil"] } })).status).toBe(403);
	expect((await call(viewer, "POST", `${base}/displayNodes/${nodeId}/displayOptions`, { title: "pwned" })).status).toBe(403);
	expect((await call(viewer, "POST", `${base}/displayNodes/${nodeId}/percents`, { x: 1 })).status).toBe(403);
	expect((await call(viewer, "POST", `/workbooks/${rid}/outputFolder`, { folderRid: project })).status).toBe(403);

	const branch = workbooks.get(rid)?.branches.get("master");
	expect(branch?.logicNodes.size).toBe(1);
	expect((branch?.logicNodes.get(nodeId)?.spec as { code: { code: string } }).code.code).toBe("result = df");
	expect(branch?.settings.globalCode).toBeUndefined();
	expect(branch?.settings.environment).toBeUndefined();
	expect(branch?.displayNodes.get(nodeId)?.options).toEqual({});
	expect(branch?.protectionSettings.isProtected).toBe(false);
	expect(workbooks.get(rid)?.branches.has("evil")).toBe(false);

	expect((await call(owner, "POST", `${base}/logicNodes-batchDelete`, { nodeIds: [nodeId] })).status).toBe(204);
});

test("nodes created by alias load back in the shape the workbook graph indexes", async () => {
	const created = await call(owner, "POST", "/workbooks", { name: `graph-${suffix}`, parentFolderRid: project });
	const base = `/workbooks/${(await created.json()).workbook.rid}/branches/master`;
	const read = async (user: CurrentUser, path: string) => (await call(user, "POST", `${base}/${path}`, {})).json();
	const batch = await call(owner, "POST", `${base}/logicNodes-batchCreate`, {
		requests: [
			{ spec: { type: "importedDataset", importedDataset: { datasetRid: `ri.foundry.main.dataset.${suffix}` } }, inputs: [], outputAlias: "orders", displayOptions: { position: { left: 1, top: 2 }, dimensions: { width: 300, height: 200 }, colorGroupId: "g" } },
			{ spec: { type: "unresolvedCode", unresolvedCode: { code: "SELECT 1", language: "SQL", inputSpecMap: { orders: { type: "table" } } } }, inputs: ["orders"], outputAlias: "summary" },
		],
	});
	expect(batch.status).toBe(200);
	const [orders, summary] = (await batch.json()).responses.map((entry: { logicNode: { id: string } }) => entry.logicNode.id);
	const byId = (nodes: { id: string }[]) => Object.fromEntries(nodes.map((node) => [node.id, node]));
	const logic = byId((await read(viewer, "logicNodes-batchGet")).nodes);
	const resolved = { type: "code", code: { code: "SELECT 1", language: "SQL", inputSpecs: { [`${orders}-data`]: { type: "table" } } } };
	expect(logic[summary]).toMatchObject({ output: `${summary}-data`, inputs: [`${orders}-data`], spec: resolved });
	const data = byId((await read(owner, "dataNodes-batchGet")).nodes);
	expect(data[`${orders}-data`]).toMatchObject({ info: { type: "importedDataset", importedDataset: { datasetRid: `ri.foundry.main.dataset.${suffix}` } } });
	expect(data[`${summary}-data`]).toMatchObject({ info: { type: "derivedVectorDataset", derivedVectorDataset: { shouldCache: false } } });

	const edited = { ...resolved, code: { ...resolved.code, code: "SELECT 2" } };
	expect((await call(owner, "POST", `${base}/logicNodes-batchUpdate`, { requests: { [summary]: { spec: edited, inputs: [`${orders}-data`] } } })).status).toBe(200);
	expect(byId((await read(owner, "logicNodes-batchGet")).nodes)[summary]).toMatchObject({ outputAlias: "summary", spec: edited });

	const options = { position: { left: 40, top: 50 }, dimensions: { width: 300, height: 200 } };
	expect((await call(owner, "PUT", `${base}/displayNodes/${orders}/displayOptions`, { options })).status).toBe(200);
	expect((await call(owner, "POST", `${base}/displayNodes-batchUpdateDisplayOptions`, { requests: { [summary]: { options } } })).status).toBe(204);
	expect((await call(owner, "PUT", `${base}/displayNodes/${orders}/percents`, { dataNodePercent: 30, logicNodePercent: 70 })).status).toBe(200);
	expect((await call(owner, "PUT", `${base}/displayNodes/${orders}/percents`, { dataNodePercent: 130 })).status).toBe(400);
	for (const [route, payload] of [["displayOptions", { options: {} }], ["percents", { dataNodePercent: 0, logicNodePercent: 100 }], ["show-descriptions", false]] as const)
		expect((await call(viewer, "PUT", `${base}/displayNodes/${orders}/${route}`, payload)).status).toBe(403);
	const display = byId((await read(viewer, "displayNodes-batchGet")).displayNodes);
	expect(display[orders]).toEqual({
		id: orders,
		options,
		displaySpec: { type: "collapsed", collapsed: { logicNode: { logicNodeId: orders, percent: 70 }, dataNode: { dataNodeId: `${orders}-data`, percent: 30, showDescription: true } } },
	});
	expect(display[summary]).toMatchObject({ options });
});
