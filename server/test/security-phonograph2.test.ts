import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { files, type Resource, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const typeId = `sp-secret-${suffix}`;
const project = `ri.compass.main.folder.sp-${suffix}`;
const dataset = `ri.foundry.main.dataset.sp-${suffix}`;
const txn = `ri.foundry-catalog.main.transaction.sp-${suffix}`;
const tableRid = `ri.phonograph2-objects.main.table.${typeId}`;
const objectRid = `ri.phonograph2-objects.main.object.${typeId}.1`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

let owner: CurrentUser;
let outsider: CurrentUser;
let member: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 200 }));
};

const leaks = async (response: Response) => response.ok && (await response.text()).includes("topsecret");

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const o = await createUser({ username: `sp-owner-${suffix}`, isAdmin: false });
	const x = await createUser({ username: `sp-outsider-${suffix}`, isAdmin: false });
	const m = await createUser({ username: `sp-member-${suffix}`, isAdmin: false });
	owner = as(o);
	outsider = as(x);
	member = as(m);
	const orgA = createOrganization(`sp-org-a-${suffix}`);
	const orgB = createOrganization(`sp-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [o.id, m.id]);
	setOrganizationMembers(orgB.rid, [x.id]);
	const now = new Date().toISOString();
	const add = (rid: string, type: Resource["type"], parent: string | null, name: string) =>
		resources.push({ rid, name, type, parent, createdBy: o.id, createdAt: now, updatedAt: now });
	add(project, "compass-project", "ri.compass.main.folder.0", `sp-${suffix}`);
	add(dataset, "dataset", project, typeId);
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,secret\n1,topsecret\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: false }, { name: "secret", type: "STRING", nullable: true }] });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: o.id } }];
	await loadServices();
});

afterAll(() => {
	delete state.roleGrants[project];
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const reads: [string, string, string, unknown?][] = [
	["table search by table rid", "POST", "/phonograph2/api/search/tables", { tableRids: [tableRid] }],
	["object read by type id and primary key", "GET", `/phonograph2/api/objects/types/${typeId}/objects/1`],
	["property read by type id and primary key", "GET", `/phonograph2/api/objects/types/${typeId}/objects/1/properties`],
	["object search across all types", "POST", "/phonograph2/api/objects/search", { query: "topsecret" }],
	["phonograph2 search alias", "POST", "/phonograph2/api/search", { query: "topsecret" }],
	["scroll by type id in body", "POST", "/phonograph2/api/scroll/initial", { objectTypeId: typeId }],
	["load by locator", "POST", "/phonograph2/api/objects/storage/load/objectsByLocator", { objectTypeId: typeId, primaryKey: { id: "1" } }],
	["load by primary key list", "POST", "/phonograph2/api/objects/load", { objectIdentifiers: [{ objectTypeId: typeId, primaryKey: { id: "1" } }] }],
];

describe("phonograph2 object reads", () => {
	test("the owner reads their own objects", async () => {
		expect(await leaks(await call(owner, "POST", "/phonograph2/api/search/tables", { tableRids: [tableRid] }))).toBe(true);
		expect(await leaks(await call(owner, "GET", `/phonograph2/api/objects/types/${typeId}/objects/1`))).toBe(true);
		expect(await leaks(await call(owner, "POST", "/phonograph2/api/objects/storage/load/objectsByLocator", { objectTypeId: typeId, primaryKey: { id: "1" } }))).toBe(true);
	});

	for (const [name, method, path, body] of reads)
		test(`${name} hides rows from other organizations and users without a role`, async () => {
			expect(await leaks(await call(outsider, method, path, body))).toBe(false);
			expect(await leaks(await call(member, method, path, body))).toBe(false);
		});

	test("object rid loads stay refused", async () => {
		expect(await leaks(await call(outsider, "POST", "/phonograph2/api/objects/storage/load/objects", [objectRid]))).toBe(false);
	});
});
