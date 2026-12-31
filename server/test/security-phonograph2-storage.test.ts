import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { files, type Resource, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const typeId = `sps-secret-${suffix}`;
const project = `ri.compass.main.folder.sps-${suffix}`;
const dataset = `ri.foundry.main.dataset.sps-${suffix}`;
const txn = `ri.foundry-catalog.main.transaction.sps-${suffix}`;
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

const edit = (value: string) => ({
	objectLocator: { objectTypeId: typeId, primaryKey: { id: "1" } },
	payload: { type: "objectModified", objectModified: { properties: { secret: value } } },
});

const leaks = async (response: Response, needle: string) => response.ok && (await response.text()).includes(needle);

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const o = await createUser({ username: `sps-owner-${suffix}`, isAdmin: false });
	const x = await createUser({ username: `sps-outsider-${suffix}`, isAdmin: false });
	const m = await createUser({ username: `sps-member-${suffix}`, isAdmin: false });
	owner = as(o);
	outsider = as(x);
	member = as(m);
	const orgA = createOrganization(`sps-org-a-${suffix}`);
	const orgB = createOrganization(`sps-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [o.id, m.id]);
	setOrganizationMembers(orgB.rid, [x.id]);
	const now = new Date().toISOString();
	const add = (rid: string, type: Resource["type"], parent: string | null, name: string) =>
		resources.push({ rid, name, type, parent, createdBy: o.id, createdAt: now, updatedAt: now });
	add(project, "compass-project", "ri.compass.main.folder.0", `sps-${suffix}`);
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

let ownerEditId = "";

describe("phonograph2 storage edits", () => {
	test("the owner writes an edit and reads it back", async () => {
		const written = await call(owner, "POST", "/phonograph2/api/storage/edits/events", edit("ownerwrote"));
		expect(written.ok).toBe(true);
		ownerEditId = (await written.json()).editLocator.id;
		const object = await call(owner, "GET", `/phonograph2/api/objects/types/${typeId}/objects/1`);
		expect(await leaks(object, "ownerwrote")).toBe(true);
		const body = { editLocators: [{ id: ownerEditId }] };
		expect(await leaks(await call(owner, "POST", "/phonograph2/api/storage/edits/events/getEditPayloadsByEditLocators", body), "ownerwrote")).toBe(true);
	});

	for (const [name, path] of [["single", "/phonograph2/api/storage/edits/events"], ["bulk", "/phonograph2/api/storage/edits/bulk"]] as const)
		test(`${name} edits by users without write access are refused and change nothing`, async () => {
			for (const user of [outsider, member]) {
				const body = name === "bulk" ? { events: [edit("tampered")] } : edit("tampered");
				const response = await call(user, "POST", path, body);
				expect(response.ok).toBe(false);
			}
			const object = await call(owner, "GET", `/phonograph2/api/objects/types/${typeId}/objects/1`);
			expect(await leaks(object, "tampered")).toBe(false);
		});

	const reads: [string, string][] = [
		["events by object type", `/phonograph2/api/storage/edits/events/objecttypes/${typeId}`],
		["reverse events by object type", `/phonograph2/api/storage/edits/reverseEvents/objecttypes/${typeId}`],
		["events by object", `/phonograph2/api/storage/edits/events/objects/ri.phonograph2-objects.main.object.${typeId}.1`],
		["every event", "/phonograph2/api/storage/edits/events"],
	];
	for (const [name, path] of reads)
		test(`${name} hide edits from users without read access`, async () => {
			expect(await leaks(await call(outsider, "GET", path), "ownerwrote")).toBe(false);
			expect(await leaks(await call(member, "GET", path), "ownerwrote")).toBe(false);
		});

	test("edit payloads by locator hide edits from users without read access", async () => {
		const body = { editLocators: [{ id: ownerEditId }] };
		expect(await leaks(await call(outsider, "POST", "/phonograph2/api/storage/edits/events/getEditPayloadsByEditLocators", body), "ownerwrote")).toBe(false);
		expect(await leaks(await call(member, "POST", "/phonograph2/api/storage/edits/events/getEditPayloadsByEditLocators", body), "ownerwrote")).toBe(false);
	});
});

describe("phonograph2 object type registry", () => {
	test("users without write access cannot deregister an object type", async () => {
		for (const user of [outsider, member]) await call(user, "DELETE", `/phonograph2/api/objects/registry/objectTypes/${typeId}`);
		const metadata = await call(owner, "GET", `/phonograph2/api/objects/registry/objectTypes/${typeId}`);
		expect(await leaks(metadata, typeId)).toBe(true);
	});
});
