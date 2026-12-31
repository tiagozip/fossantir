import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { addMember, createGroup, createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, type Resource, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
import markings from "../services/markings";

await loadServices();

const suffix = crypto.randomUUID().slice(0, 8);
const rid = `ri.foundry.main.dataset.actw-${suffix}`;
const name = `ledger_${suffix}`;
const stamp = new Date().toISOString();
const dataOf = () => files.find((f) => f.datasetRid === rid)?.content ?? "";

const person = (id: string, username: string): CurrentUser => ({ id, username, displayName: username, email: `${username}@example.com`, isAdmin: false });
let outsider: CurrentUser;
let insider: CurrentUser;

const submit = (user: CurrentUser, path: string, payload: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost/actions/api${path}`);
		const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }), url, url.pathname);
		return { status: response?.status, text: (await response?.text()) ?? "" };
	});

const create = (id: string, label: string) => ({
	actionTypeRid: `ri.actions.main.action-type.create-${name}`,
	parameters: { [`ri.actions.main.parameter.create-${name}.id`]: id, [`ri.actions.main.parameter.create-${name}.label`]: label },
});

beforeAll(async () => {
	await pg`delete from kv where namespace = 'multipass-markings'`;
	const [a, b] = await Promise.all([createUser({ username: `actw-out-${suffix}` }), createUser({ username: `actw-in-${suffix}` })]);
	outsider = person(a.id, a.username);
	insider = person(b.id, b.username);
	const group = await createGroup(`actw-writers-${suffix}`);
	await addMember(group.id, insider.id);
	const post = async (path: string, payload: unknown) => {
		const url = new URL(`http://localhost${path}`);
		const response = await markings.handle({ url, path, method: "POST", req: new Request(url, { method: "POST" }), body: async () => payload });
		return (await response?.json()) as any;
	};
	const base = "/multipass/api/authz/markings";
	const category = await post(`${base}/categories/v2`, { displayName: `Ledger-${suffix}` });
	const marking = await post(`${base}/categories/${category.category.id}/markings/v2`, { displayName: "Ledger", principalIdsToGrant: [group.id] });
	const content = "id,label\n1,one\n";
	resources.push({ rid, name, type: "dataset", parent: null, createdBy: "test", createdAt: stamp, updatedAt: stamp, markings: [marking.marking.id] } as Resource);
	branches.push({ id: "master", rid: `${rid}.master`, datasetRid: rid, parentBranchId: null, createdAt: stamp });
	transactions.push({ rid: `${rid}.txn`, datasetRid: rid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: stamp, closedAt: stamp });
	files.push({ path: "data.csv", datasetRid: rid, transactionRid: `${rid}.txn`, sizeBytes: content.length, content });
	schemas.push({ datasetRid: rid, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: false }, { name: "label", type: "STRING", nullable: true }] });
});

test("a create action cannot write into a dataset the caller cannot access", async () => {
	for (const path of ["/actions", "/actionsV2", "/actions/async", "/actionssV2"]) {
		const res = await submit(outsider, path, create(`x${path.length}`, "planted"));
		expect(res.status).toBe(403);
	}
	expect(dataOf()).not.toContain("planted");
});

test("table edits cannot create objects in a dataset the caller cannot access", async () => {
	for (const path of ["/actions/apply/table-edit", "/actions/apply/table-edit-v2"]) {
		const res = await submit(outsider, path, { actions: [{ requestId: "r", request: create(`t${path.length}`, "batched") }] });
		expect(res.status).toBe(403);
	}
	expect(dataOf()).not.toContain("batched");
});

test("a caller holding the marking can still create objects", async () => {
	const res = await submit(insider, "/actions", create("2", "legit"));
	expect(res.status).toBe(200);
	expect(dataOf()).toContain("2,legit");
});

test("an outsider cannot revert an action on a dataset they cannot access", async () => {
	const applied = await submit(insider, "/actions", create("3", "keepme"));
	expect(applied.status).toBe(200);
	const { actionRid } = JSON.parse(applied.text);
	const reverted = await submit(outsider, "/actions/revert", { actionRid });
	expect(reverted.status).toBe(403);
	expect(dataOf()).toContain("3,keepme");
	const edits = await userContext.run(outsider, async () => {
		const url = new URL(`http://localhost/actions/api/actions/edits/${actionRid}`);
		const response = await dispatch(new Request(url), url, url.pathname);
		return { status: response?.status, text: (await response?.text()) ?? "" };
	});
	expect(edits.text).not.toContain("keepme");
	const own = await submit(insider, "/actions/revert", { actionRid });
	expect(own.status).toBe(200);
	expect(dataOf()).not.toContain("3,keepme");
});
