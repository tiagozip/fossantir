import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.arp-${suffix}`;
const agentRid = `ri.aip-agents.main.agent.arp-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;

const person = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `arp-${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return (await userContext.run(user, () => dispatch(req, url, url.pathname))) as Response;
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = await person("owner");
	viewer = await person("viewer");
	outsider = await person("outsider");
	const time = new Date().toISOString();
	resources.push(
		{ rid: project, name: project, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: time, updatedAt: time },
		{ rid: agentRid, name: "agent", type: "aip-agent" as never, parent: project, createdBy: owner.id, createdAt: time, updatedAt: time },
	);
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	delete state.roleGrants[project];
	for (const rid of [project, agentRid]) resources.splice(resources.findIndex((resource) => resource.rid === rid), 1);
});

test("a viewer can bulk load and resolve shared worksheets but not edit them", async () => {
	const base = "/foundry-sql-server/api/worksheets";
	const { rid } = await (await call(owner, "POST", `${base}/create`, { name: "Shared", content: "select 1", location: { folderRid: project } })).json();
	for (const path of ["/get/bulk", "/resolve/bulk"]) {
		const loaded = await call(viewer, "PUT", `${base}${path}`, { worksheetRids: [rid] });
		expect(loaded.status).toBe(200);
		expect(Object.keys(await loaded.json())).toEqual([rid]);
		const refused = await call(outsider, "PUT", `${base}${path}`, { worksheetRids: [rid] });
		expect(refused.status).toBe(403);
		expect(await refused.text()).not.toContain("select 1");
	}
	expect((await call(viewer, "PUT", `${base}/update`, { worksheetRid: rid, content: "drop" })).status).toBe(403);
	expect((await call(viewer, "PUT", `${base}/staging/commit`, { worksheetRid: rid })).status).toBe(403);
	expect((await (await call(owner, "GET", `${base}/${rid}`)).json()).versionV2.content).toBe("select 1");
});

test("a viewer of an agent can start a session and list only their own", async () => {
	const base = "/aip-agents/api/sessions";
	const mine = await call(viewer, "PUT", `${base}/create/v2`, { agentRid });
	expect(mine.status).toBe(200);
	const { sessionRid } = await mine.json();
	const theirs = await (await call(owner, "PUT", `${base}/create`, { agentRid })).json();
	for (const path of [`${base}/${agentRid}/history`, `${base}/history`]) {
		const history = await call(viewer, "PUT", path, { limit: 20 });
		expect(history.status).toBe(200);
		expect((await history.json()).sessions.map((session: { sessionRid: string }) => session.sessionRid)).toEqual([sessionRid]);
	}
	expect(theirs.sessionRid).not.toBe(sessionRid);
	expect((await call(outsider, "PUT", `${base}/create/v2`, { agentRid })).status).toBe(403);
	expect((await call(outsider, "PUT", `${base}/${agentRid}/history`, {})).status).toBe(403);
});

test("a viewer of an object type's dataset can aggregate its objects", async () => {
	const typeId = `arp-${suffix}`;
	const datasetRid = `ri.foundry.main.dataset.${typeId}`;
	const transactionRid = `ri.foundry-catalog.main.transaction.${typeId}`;
	const time = new Date().toISOString();
	resources.push({ rid: datasetRid, name: typeId, type: "dataset", parent: project, createdBy: owner.id, createdAt: time, updatedAt: time });
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${typeId}`, datasetRid, parentBranchId: null, createdAt: time });
	transactions.push({ rid: transactionRid, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: time, closedAt: time });
	const content = "id,amount\n1,10\n2,20\n";
	files.push({ path: "part-0.csv", datasetRid, transactionRid, sizeBytes: content.length, content });
	schemas.push({ datasetRid, branchId: "master", fields: [{ name: "id", type: "INTEGER", nullable: true }, { name: "amount", type: "INTEGER", nullable: true }] });
	const query = {
		objectSet: { type: "base", base: { objectTypeId: `ri.ontology.main.object-type.${typeId}` } },
		aggregation: { metrics: { total: { type: "count", count: {} } } },
	};
	const path = "/object-set-service/api/aggregate-v2";
	const results = await Promise.all([owner, viewer].map(async (user) => {
		const response = await call(user, "PUT", path, query);
		expect(response.status).toBe(200);
		return (await response.json()).result;
	}));
	expect(JSON.stringify(results[0])).toContain("2");
	expect(results[1]).toEqual(results[0]);
	expect((await call(outsider, "PUT", path, query)).status).toBe(403);
});
