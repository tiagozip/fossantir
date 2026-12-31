import { afterAll, beforeAll, expect, test } from "bun:test";
import type { ServerWebSocket } from "bun";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { flushObjectEdits } from "../lib/object-changes";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { objectSetWatcherSocketData } from "../services/object-set-watcher";

const suffix = crypto.randomUUID().slice(0, 8);
const aliceType = `ow-a-${suffix}`;
const bobType = `ow-b-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};

const seedType = (typeId: string, owner: string) => {
	const now = new Date().toISOString();
	const project = `ri.compass.main.folder.${typeId}`;
	const dataset = `ri.foundry.main.dataset.${typeId}`;
	resources.push({ rid: project, name: typeId, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner, createdAt: now, updatedAt: now });
	resources.push({ rid: dataset, name: typeId, type: "dataset", parent: project, createdBy: owner, createdAt: now, updatedAt: now });
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${typeId}`, datasetRid: dataset, parentBranchId: null, createdAt: now });
	const txn = `ri.foundry-catalog.main.transaction.${typeId}`;
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,secret\n1,original\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: true }, { name: "secret", type: "STRING", nullable: true }] });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: owner } }];
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `ow-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `ow-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`ow-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`ow-org-b-${suffix}`).rid, [b.id]);
	seedType(aliceType, a.id);
	seedType(bobType, b.id);
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const subscribe = (user: CurrentUser, typeId: string) => {
	const sent: Record<string, any>[] = [];
	const data = userContext.run(user, () => objectSetWatcherSocketData());
	const socket = { data, send: (message: string) => sent.push(JSON.parse(message)) } as unknown as ServerWebSocket<unknown>;
	data.message(socket, JSON.stringify({ id: "r1", requests: [{ objectSet: { type: "base", base: { objectTypeId: typeId } } }] }));
	return { sent, close: () => data.close(socket) };
};

const settle = async () => {
	for (let i = 0; i < 20; i++) {
		await flushObjectEdits();
		await Bun.sleep(25);
	}
};

test("a watcher socket only streams edits of object types its user can read", async () => {
	const spy = subscribe(alice, bobType);
	const own = subscribe(bob, bobType);
	await settle();
	const edit = await call(bob, "POST", "/actions/api/actionsV2", {
		actionTypeRid: `ri.actions.main.action-type.modify-${bobType}`,
		parameters: { objectRid: `ri.phonograph2-objects.main.object.${bobType}.1`, secret: "bob-private" },
	});
	expect(edit.status).toBe(200);
	await settle();
	const leaked = spy.sent.filter((message) => message.type === "objectSetChanged");
	expect(JSON.stringify(leaked)).not.toContain("bob-private");
	expect(leaked).toEqual([]);
	const delivered = own.sent.filter((message) => message.type === "objectSetChanged");
	expect(JSON.stringify(delivered)).toContain("bob-private");
	spy.close();
	own.close();
});
