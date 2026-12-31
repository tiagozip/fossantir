import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { pg } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, type Resource, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const typeName = `s32-${suffix}`;
const project = `ri.compass.main.folder.s32-${suffix}`;
const dataset = `ri.foundry.main.dataset.s32-${suffix}`;
const txn = `ri.foundry-catalog.main.transaction.s32-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

let alice: CurrentUser;
let bob: CurrentUser;
let carol: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `s32-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `s32-bob-${suffix}`, isAdmin: false });
	const c = await createUser({ username: `s32-carol-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	carol = as(c);
	const orgA = createOrganization(`s32-org-a-${suffix}`);
	const orgB = createOrganization(`s32-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id, c.id]);
	setOrganizationMembers(orgB.rid, [b.id]);
	const now = new Date().toISOString();
	const resource = (rid: string, type: Resource["type"], parent: string, name: string) =>
		resources.push({ rid, name, type, parent, createdBy: a.id, createdAt: now, updatedAt: now });
	resource(project, "compass-project", "ri.compass.main.folder.0", `s32-project-${suffix}`);
	resource(dataset, "dataset", project, typeName);
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.s32-${suffix}`, datasetRid: dataset, parentBranchId: null, createdAt: now });
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,secret\n1,topsecret-alpha\n2,topsecret-beta\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({
		datasetRid: dataset,
		branchId: "master",
		fields: [
			{ name: "id", type: "INTEGER", nullable: true },
			{ name: "secret", type: "STRING", nullable: true },
		],
	});
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: a.id } }];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const loadBody = { objectSet: { type: "base", objectType: typeName } };
const aggregateBody = { objectSet: { type: "base", objectType: typeName }, aggregation: [{ type: "count" }] };

describe("ontology v2 object sets by api name", () => {
	test("the owner loads the objects", async () => {
		const response = await call(alice, "POST", "/api/v2/ontologies/default/objectSets/loadObjects", loadBody);
		expect(response.status).toBe(200);
		expect(JSON.stringify(await response.json())).toContain("topsecret-alpha");
	});

	test("another organization cannot load the objects", async () => {
		const response = await call(bob, "POST", "/api/v2/ontologies/default/objectSets/loadObjects", loadBody);
		expect(response.status).toBe(404);
		expect(await response.text()).not.toContain("topsecret");
	});

	test("an org member without a role cannot load the objects", async () => {
		const response = await call(carol, "POST", "/api/v2/ontologies/default/objectSets/loadObjects", loadBody);
		expect(response.status).toBe(403);
	});

	test("another organization cannot aggregate the objects", async () => {
		const response = await call(bob, "POST", "/api/v2/ontologies/default/objectSets/aggregate", aggregateBody);
		expect(response.status).toBe(404);
	});

	test("static object keys of another organization are refused", async () => {
		const response = await call(bob, "POST", "/api/v2/ontologies/default/objectSets/loadObjects", {
			objectSet: { type: "static", objectType: typeName, objects: [1, 2] },
		});
		expect(response.status).toBe(404);
		expect(await response.text()).not.toContain("topsecret");
	});
});

const ids = async () => {
	const response = await call(alice, "POST", "/api/v2/ontologies/default/objectSets/loadObjects", loadBody);
	return ((await response.json()) as { data: { id: number }[] }).data.map((row) => row.id).sort((a, b) => a - b);
};

describe("ontology v2 actions", () => {
	const apply = (user: CurrentUser, kind: string, verb: string, data: unknown) =>
		call(user, "POST", `/api/v2/ontologies/default/actions/${kind}-${typeName}/${verb}`, data);

	test("another organization cannot create objects in the type", async () => {
		const response = await apply(bob, "create", "apply", { parameters: { id: 77, secret: "planted" } });
		expect(response.status).toBe(404);
		const batch = await apply(bob, "create", "applyBatch", { requests: [{ parameters: { id: 78, secret: "planted" } }] });
		expect(batch.status).toBe(404);
		expect(await ids()).toEqual([1, 2]);
	});

	test("another organization cannot modify or delete objects in the type", async () => {
		const modify = await apply(bob, "modify", "apply", { parameters: { objectRid: 1, secret: "changed" } });
		expect(modify.status).toBe(404);
		const remove = await apply(bob, "delete", "apply", { parameters: { objectRid: 2 } });
		expect(remove.status).toBe(404);
		expect(await ids()).toEqual([1, 2]);
	});

	test("another organization cannot probe objects through validate", async () => {
		const response = await apply(bob, "create", "validate", { parameters: { id: 1 } });
		expect(response.status).toBe(404);
	});

	test("an org member without a role cannot write", async () => {
		const response = await apply(carol, "create", "apply", { parameters: { id: 79, secret: "planted" } });
		expect(response.status).toBe(403);
		expect(await ids()).toEqual([1, 2]);
	});

	test("the owner can still apply", async () => {
		const response = await apply(alice, "create", "apply", { parameters: { id: 90, secret: "own" } });
		expect(response.status).toBe(200);
		expect(await ids()).toEqual([1, 2, 90]);
	});
});

describe("openapi generate", () => {
	const generate = (user: CurrentUser, data: unknown) => call(user, "POST", "/ai-fde/api/openapi/generate", data);

	beforeAll(async () => {
		await pg`insert into object_types (id, rid, dataset_rid, primary_key, properties)
			values (${typeName}, ${`ri.ontology.main.object-type.${typeName}`}, ${dataset}, 'id', ${[{ name: "id", type: "INTEGER" }, { name: "secret", type: "STRING" }] as object})
			on conflict (id) do nothing`;
	});

	afterAll(async () => {
		await pg`delete from object_types where id = ${typeName}`;
	});

	test("the owner gets the spec of the type", async () => {
		const response = await generate(alice, {});
		expect(response.status).toBe(200);
		expect(await response.text()).toContain(typeName);
	});

	test("another organization does not see the type", async () => {
		const response = await generate(bob, {});
		expect(await response.text()).not.toContain(typeName);
	});

	test("another organization cannot request the type by api name", async () => {
		const response = await generate(bob, { objectTypeRids: [typeName] });
		expect(await response.text()).not.toContain("secret");
	});

	test("an org member without a role does not see the type", async () => {
		const response = await generate(carol, {});
		expect(await response.text()).not.toContain(typeName);
	});
});

describe("search arounds", () => {
	const create = (user: CurrentUser, parentFolderRid: string) =>
		call(user, "POST", "/opus-server/api/search-around/v2", { name: "s32", parentFolderRid, searchAround: { startingObjectTypes: [] } });

	test("another organization cannot create one in the project", async () => {
		expect((await create(bob, project)).status).toBe(404);
	});

	test("an org member without a role cannot create one in the project", async () => {
		expect((await create(carol, project)).status).toBe(403);
	});

	test("the owner creates one and only the owner reads it", async () => {
		const created = await create(alice, project);
		expect(created.status).toBe(200);
		const rid = (await created.json()) as string;
		expect((await call(alice, "GET", `/opus-server/api/search-around/v2/${rid}`)).status).toBe(200);
		expect((await call(bob, "GET", `/opus-server/api/search-around/v2/${rid}`)).status).toBe(404);
		expect((await call(carol, "GET", `/opus-server/api/search-around/v2/${rid}`)).status).toBe(403);
	});
});

describe("internal scenarios", () => {
	const internal = (user: CurrentUser, path: string, data: unknown) => call(user, "POST", `/ai-fde/api/internal/scenarios${path}`, data);

	test("another user cannot delete a scenario they did not create", async () => {
		const rid = `ri.actions.main.scenario.s32-${crypto.randomUUID()}`;
		expect((await internal(alice, "/create-scenario-with-preallocated-rid", { scenarioRid: rid })).status).toBe(200);
		const deleted = await internal(bob, "/delete-scenarios-metadata", { scenarioRids: [rid] });
		expect(((await deleted.json()) as { deletedScenarioRids: string[] }).deletedScenarioRids).toEqual([]);
		expect((await pg`select 1 from action_scenarios where scenario_rid = ${rid}`).length).toBe(1);
		const own = await internal(alice, "/delete-scenarios-metadata", { scenarioRids: [rid] });
		expect(((await own.json()) as { deletedScenarioRids: string[] }).deletedScenarioRids).toEqual([rid]);
		expect((await pg`select 1 from action_scenarios where scenario_rid = ${rid}`).length).toBe(0);
	});
});
