import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, type Resource, resources, schemas, transactions } from "../lib/store";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.s15-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.s15-a-${suffix}`;
const tableA = `s15secret${suffix.replace(/-/g, "")}`;
const txnA = `ri.foundry-catalog.main.transaction.s15-a-${suffix}`;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

let alice: CurrentUser;
let bob: CurrentUser;
let viewer: CurrentUser;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const resource = (rid: string, type: Resource["type"], parent: string | null, createdBy: string, name: string) => {
	const stamp = new Date().toISOString();
	resources.push({ rid, name, type, parent, createdBy, createdAt: stamp, updatedAt: stamp });
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown, contentType = "application/json") => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": contentType },
		body: data === undefined ? undefined : typeof data === "string" ? data : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 200 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `s15-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `s15-bob-${suffix}`, isAdmin: false });
	const v = await createUser({ username: `s15-viewer-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	viewer = as(v);
	resource(projectA, "compass-project", "ri.compass.main.folder.0", a.id, `s15-project-${suffix}`);
	resource(datasetA, "dataset", projectA, a.id, tableA);
	const stamp = new Date().toISOString();
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.s15-a-${suffix}`, datasetRid: datasetA, parentBranchId: null, createdAt: stamp });
	transactions.push({ rid: txnA, datasetRid: datasetA, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: stamp, closedAt: stamp });
	const content = "id,secret\n1,top-secret-alpha\n";
	files.push({ path: "data.csv", datasetRid: datasetA, transactionRid: txnA, sizeBytes: content.length, content });
	schemas.push({
		datasetRid: datasetA,
		branchId: "master",
		fields: [
			{ name: "id", type: "INTEGER", nullable: false },
			{ name: "secret", type: "STRING", nullable: false },
		],
	});
	await loadServices();
	state.roleGrants[projectA] = [
		{ role: "compass:manage", principal: { type: "USER", id: a.id } },
		{ role: "compass:view", principal: { type: "USER", id: v.id } },
	];
});

afterAll(() => {
	delete state.roleGrants[projectA];
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

describe("fossantir-ai", () => {
	test("sql over another user's dataset is refused", async () => {
		const own = await call(alice, "POST", "/fossantir/api/ai/sql", { query: `select secret from "${tableA}"` });
		expect(own.status).toBe(200);
		expect(await own.text()).toContain("top-secret-alpha");
		const foreign = await call(bob, "POST", "/fossantir/api/ai/sql", { query: `select secret from "${tableA}"` });
		const body = await foreign.text();
		expect(body).not.toContain("top-secret-alpha");
		expect(foreign.status).toBe(400);
	});

	test("the catalog hides datasets the caller cannot read", async () => {
		const own = await call(alice, "GET", "/fossantir/api/ai/catalog");
		expect(await own.text()).toContain(tableA);
		const foreign = await call(bob, "GET", "/fossantir/api/ai/catalog");
		expect(await foreign.text()).not.toContain(tableA);
	});
});

describe("fossantir-data", () => {
	test("appending rows to another user's dataset is refused", async () => {
		const refused = await call(viewer, "POST", `/fossantir/api/data/datasets/${datasetA}/rows`, "id,secret\n9,injected\n", "text/csv");
		expect(refused.status).toBe(403);
		const own = await call(alice, "GET", `/fossantir/api/data/datasets/${datasetA}`);
		expect((await own.json()).rowCount).toBe(1);
	});

	test("the dataset listing hides datasets the caller cannot read", async () => {
		const own = await call(alice, "GET", "/fossantir/api/data/datasets");
		expect(await own.text()).toContain(tableA);
		const foreign = await call(bob, "GET", "/fossantir/api/data/datasets");
		expect(await foreign.text()).not.toContain(tableA);
	});

	test("creating a dataset inside another user's project is refused", async () => {
		const refused = await call(viewer, "POST", "/fossantir/api/data/datasets", { name: `s15-intruder-${suffix}`, folderRid: projectA });
		expect(refused.status).toBe(403);
		expect(resources.some((r) => r.name === `s15-intruder-${suffix}`)).toBe(false);
	});
});

describe("fossantir-annotations", () => {
	test("briefings belong to their owner", async () => {
		const created = await call(alice, "POST", "/fossantir/api/annotations/briefings", { title: `s15-alice-briefing-${suffix}`, items: [] });
		expect(created.status).toBe(201);
		const briefing = (await created.json()) as { id: string; shareToken: string };
		expect(await (await call(alice, "GET", "/fossantir/api/annotations/briefings")).text()).toContain(briefing.id);
		const listed = await call(bob, "GET", "/fossantir/api/annotations/briefings");
		expect(await listed.text()).not.toContain(briefing.id);
		expect((await call(bob, "GET", `/fossantir/api/annotations/briefings/${briefing.id}`)).status).toBe(404);
		expect((await call(bob, "PUT", `/fossantir/api/annotations/briefings/${briefing.id}`, { title: "pwned" })).status).toBe(404);
		expect((await call(bob, "DELETE", `/fossantir/api/annotations/briefings/${briefing.id}`)).status).toBe(404);
		const shared = await call(bob, "GET", `/fossantir/api/annotations/shared/${briefing.shareToken}`);
		expect(shared.status).toBe(200);
		const still = await call(alice, "GET", `/fossantir/api/annotations/briefings/${briefing.id}`);
		expect((await still.json()).title).toBe(`s15-alice-briefing-${suffix}`);
	});
});

describe("flow", () => {
	test("flows, their runs and their work state belong to their owner", async () => {
		const created = await call(alice, "POST", "/flow/api/flows", { name: `s15-alice-flow-${suffix}` });
		const flow = (await created.json()) as { rid: string };
		expect((await call(bob, "GET", `/flow/api/flows/${flow.rid}`)).status).toBe(404);
		expect(await (await call(bob, "GET", "/flow/api/flows")).text()).not.toContain(flow.rid);
		expect((await call(bob, "PUT", `/flow/api/flows/${flow.rid}`, { name: "pwned" })).status).toBe(404);
		expect((await call(bob, "POST", `/flow/api/flows/${flow.rid}/runs`, {})).status).toBe(404);
		expect((await call(bob, "GET", `/flow/api/flows/${flow.rid}/runs`)).status).toBe(404);
		expect((await call(bob, "DELETE", `/flow/api/flows/${flow.rid}`)).status).toBe(404);
		const own = await call(alice, "GET", `/flow/api/flows/${flow.rid}`);
		expect((await own.json()).name).toBe(`s15-alice-flow-${suffix}`);
	});

	test("work state and quick graphs are not readable by another user", async () => {
		const key = `/flow/api/work-state/ri.workflow.main.s15-${suffix}/draft`;
		expect((await call(alice, "POST", key, { workState: { note: "alice-private" } })).status).toBe(200);
		const foreign = await call(bob, "GET", key);
		expect(await foreign.text()).not.toContain("alice-private");
		expect((await call(bob, "DELETE", key)).status).toBe(403);
		expect(await (await call(alice, "GET", key)).text()).toContain("alice-private");
		const graph = await call(alice, "POST", "/flow/api/workflow-builder-quick-graph", {
			workflow: { nodes: [{ id: "alice-private-node" }] },
		});
		const id = (await graph.json()) as string;
		const read = await call(bob, "GET", `/flow/api/workflow-builder-quick-graph/${id}`);
		expect(await read.text()).not.toContain("alice-private-node");
		expect(
			await (await call(alice, "GET", `/flow/api/workflow-builder-quick-graph/${id}`)).text(),
		).toContain("alice-private-node");
	});
});

describe("flink-profiles", () => {
	test("another user cannot rewrite or delete a profile", async () => {
		const created = await call(alice, "POST", "/flink-cluster-manager/api/profiles", { name: `s15-profile-${suffix}` });
		const profile = (await created.json()) as { rid: string };
		const path = `/flink-cluster-manager/api/profiles/${profile.rid}`;
		expect((await call(bob, "PUT", path, { name: "pwned" })).status).toBe(403);
		expect((await call(bob, "POST", `${path}/config`, { token: "pwned" })).status).toBe(403);
		expect((await call(bob, "POST", `${path}/permissions`, { everyone: "manage" })).status).toBe(403);
		expect((await call(bob, "DELETE", path)).status).toBe(403);
		const still = await call(alice, "GET", path);
		expect(still.status).toBe(200);
		expect((await still.json()).name).toBe(`s15-profile-${suffix}`);
	});
});

describe("fossantir-entity-resolution", () => {
	test("candidates never read a dataset the caller cannot read", async () => {
		const own = await call(alice, "GET", "/fossantir/api/entity-resolution/object-types");
		expect(await own.text()).toContain(tableA);
		const foreign = await call(bob, "GET", "/fossantir/api/entity-resolution/object-types");
		expect(await foreign.text()).not.toContain(tableA);
		const pairs = await call(bob, "POST", "/fossantir/api/entity-resolution/candidates", { objectTypes: [tableA] });
		expect(pairs.status).toBe(404);
		const everything = await call(bob, "POST", "/fossantir/api/entity-resolution/candidates", {});
		expect(await everything.text()).not.toContain("top-secret-alpha");
	});
});

describe("row level policies", () => {
	test("raw sql and the catalog honour a row policy the way the export does", async () => {
		attachPolicy(datasetA, "gps:view", { condition: { type: "true" }, columnPolicies: { secret: { type: "false" } } });
		try {
			expect((await call(alice, "GET", `/fossantir/api/export/${datasetA}?format=csv`)).status).toBe(403);
			const raw = await call(alice, "POST", "/fossantir/api/ai/sql", { query: `select secret from "${tableA}"` });
			expect(await raw.text()).not.toContain("top-secret-alpha");
		} finally {
			clearPolicies(datasetA);
		}
	});
});
