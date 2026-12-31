import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, type Resource, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const typeId = `swa-${suffix}`;
const project = `ri.compass.main.folder.swa-${suffix}`;
const dataset = `ri.foundry.main.dataset.${typeId}`;
const txn = `ri.foundry-catalog.main.transaction.swa-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `swa-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `swa-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`swa-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`swa-org-b-${suffix}`).rid, [b.id]);
	const now = new Date().toISOString();
	const resource = (rid: string, type: Resource["type"], parent: string) =>
		resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy: a.id, createdAt: now, updatedAt: now });
	resource(project, "compass-project", "ri.compass.main.folder.0");
	resource(dataset, "dataset", project);
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.swa-${suffix}`, datasetRid: dataset, parentBranchId: null, createdAt: now });
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,secret\n1,alice-secret\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "INTEGER", nullable: true }, { name: "secret", type: "STRING", nullable: true }] });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: a.id } }];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const rawEdits = async (user: CurrentUser, actionRid: string) => {
	const { default: writeback } = await import("../services/objects-writeback");
	const url = new URL(`http://localhost/actions/api/actions/edits/${actionRid}`);
	return userContext.run(user, async () => (await writeback.handle({ url, path: url.pathname, method: "GET", req: new Request(url), body: async () => ({}) }))?.json());
};

test("another organization cannot read or revert an action on objects it cannot write", async () => {
	const applied = await call(alice, "POST", "/actions/api/actionsV2", {
		actionTypeRid: `ri.actions.main.action-type.create-${typeId}`,
		parameters: { id: "9", secret: "alice-edited" },
	});
	expect(applied.status).toBe(200);
	const actionRid = (await applied.json()).outcome.success.actionRid;
	expect((await rawEdits(alice, actionRid)).edits[0].properties.secret).toBe("alice-edited");
	expect(JSON.stringify(await (await rawEdits(bob, actionRid)))).not.toContain("alice-edited");
	const bulk = await call(bob, "POST", "/actions/api/actions/edits-v2", { actionRids: [actionRid] });
	expect(JSON.stringify(await bulk.json())).not.toContain(typeId);
	const log = await call(bob, "POST", "/actions/api/actions/log/object/batch", {
		filter: { objectLocatorFilter: { type: "objectEdited", objectEdited: { objectTypeId: typeId, primaryKey: { id: "9" } } } },
	});
	expect((await log.json()).values).toEqual([]);
	const revert = await call(bob, "POST", "/actions/api/actions/revert", { actionRid });
	expect(JSON.stringify(await revert.json())).not.toContain("success");
	expect((await rawEdits(alice, actionRid)).edits[0].properties.secret).toBe("alice-edited");
	const reverted = await call(alice, "POST", "/actions/api/actions/revert", { actionRid });
	expect((await reverted.json()).type).toBe("success");
});

test("another organization cannot create, modify or delete objects of a type it cannot write", async () => {
	const created = await call(alice, "POST", "/actions/api/actionsV2", {
		actionTypeRid: `ri.actions.main.action-type.create-${typeId}`,
		parameters: { id: "20", secret: "alice-own" },
	});
	expect(created.status).toBe(200);
	const forged = await call(bob, "POST", "/actions/api/actionsV2", {
		actionTypeRid: `ri.actions.main.action-type.create-${typeId}`,
		parameters: { id: "21", secret: "bob-forged" },
	});
	expect(forged.status).not.toBe(200);
	const hijacked = await call(bob, "POST", "/actions/api/actionsV2", {
		actionTypeRid: `ri.actions.main.action-type.modify-${typeId}`,
		parameters: { id: "20", secret: "bob-hijack" },
	});
	expect(hijacked.status).not.toBe(200);
	const wiped = await call(bob, "POST", "/actions/api/actionsV2", {
		actionTypeRid: `ri.actions.main.action-type.delete-${typeId}`,
		parameters: { id: "20" },
	});
	expect(wiped.status).not.toBe(200);
	const read = await call(alice, "PUT", "/object-set-service/api/objectSets/objects", { objectSet: { type: "base", base: { objectTypeId: typeId } } });
	const text = JSON.stringify(await read.json());
	expect(text).toContain("alice-own");
	expect(text).not.toContain("bob-forged");
	expect(text).not.toContain("bob-hijack");
});
