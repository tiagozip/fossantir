import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dataDir, type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.vsf-${suffix}`;
let owner: CurrentUser;

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	return (await userContext.run(owner, () => dispatch(req, url, url.pathname))) as Response;
};

beforeAll(async () => {
	await loadServices();
	const user = await createUser({ username: `vsf-owner-${suffix}`, isAdmin: false });
	owner = { id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false };
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `vsf-${suffix}`, type: "compass-project" as Resource["type"], parent: "ri.compass.main.folder.0", createdBy: user.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: user.id } }];
});

afterAll(() => {
	delete state.roleGrants[project];
	const index = resources.findIndex((r) => r.rid === project);
	if (index >= 0) resources.splice(index, 1);
});

const runSql = async (code: string) => {
	const created = await call("POST", "/vector/api/workbooks", { name: `wb-${crypto.randomUUID().slice(0, 8)}`, parentFolderRid: project });
	const rid = (await created.json()).workbook.rid as string;
	const base = `/vector/api/workbooks/${rid}/branches/master`;
	const node = await call("POST", `${base}/logicNodes`, { spec: { type: "code", code: { language: "SQL", code, inputSpecs: {} } }, inputs: [], outputAlias: "result" });
	const id = (await node.json()).logicNode.id as string;
	await call("POST", `/ai-fde/api/workbooks/${rid}/branches/master/run-build`, { nodeIdsFilter: [id] });
	const output = await call("GET", `${base}/logicNodes/${id}/buildOutputs?includeFoundryPreview=true`);
	return JSON.stringify(await output.json());
};

test("a workbook sql node cannot read dataset files or server data from disk", async () => {
	const csv = join(dataDir, "datasets/ri.foundry.main.dataset.airports/master/ri.foundry-catalog.main.transaction.airports-1/data.csv");
	const direct = await runSql(`select * from read_csv('${csv}')`);
	expect(direct).not.toContain("New York");
	expect(direct).toContain("file system operations are disabled");
	const listed = await runSql(`select file from glob('${join(dataDir, "datasets")}/*/*/*/*')`);
	expect(listed).not.toContain("ri.foundry.main.dataset");
	const settings = await runSql(`select content from read_text('${join(dataDir, "fossantir-settings.json")}')`);
	expect(settings).toContain("file system operations are disabled");
	expect(settings).not.toContain("\"content\":[");
});

test("a workbook sql node still computes over its own inputs", async () => {
	const out = await runSql("select 1 + 1 as two");
	expect(out).toContain("two");
});
