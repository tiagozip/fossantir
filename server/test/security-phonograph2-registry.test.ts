import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { files, linkTypeDefs, type Resource, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const typeId = `spr${suffix}`;
const linkId = `sprlink${suffix}`;
const project = `ri.compass.main.folder.spr-${suffix}`;
const dataset = `ri.foundry.main.dataset.spr-${suffix}`;
const txn = `ri.foundry-catalog.main.transaction.spr-${suffix}`;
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

const leaks = async (response: Response, needle: string) => response.ok && (await response.text()).includes(needle);

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const o = await createUser({ username: `spr-owner-${suffix}`, isAdmin: false });
	const x = await createUser({ username: `spr-outsider-${suffix}`, isAdmin: false });
	const m = await createUser({ username: `spr-member-${suffix}`, isAdmin: false });
	owner = as(o);
	outsider = as(x);
	member = as(m);
	const orgA = createOrganization(`spr-org-a-${suffix}`);
	const orgB = createOrganization(`spr-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [o.id, m.id]);
	setOrganizationMembers(orgB.rid, [x.id]);
	const now = new Date().toISOString();
	const add = (rid: string, type: Resource["type"], parent: string | null, name: string) =>
		resources.push({ rid, name, type, parent, createdBy: o.id, createdAt: now, updatedAt: now });
	add(project, "compass-project", "ri.compass.main.folder.0", `spr-${suffix}`);
	add(dataset, "dataset", project, typeId);
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,secret\n1,topsecret\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: false }, { name: "secret", type: "STRING", nullable: true }] });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: o.id } }];
	linkTypeDefs.push({ id: linkId, rid: `ri.ontology.main.link-type.${linkId}`, fromObjectType: typeId, toObjectType: typeId, fromKey: "id", toKey: "id", cardinality: "MANY_TO_MANY", metadata: {} });
	await loadServices();
	await call(owner, "POST", `/phonograph2/api/objects/registry/objectTypes/${typeId}`, {});
	await call(owner, "POST", `/phonograph2/api/objects/registry/relations/${linkId}`, {});
});

afterAll(() => {
	delete state.roleGrants[project];
	const index = linkTypeDefs.findIndex((def) => def.id === linkId);
	if (index >= 0) linkTypeDefs.splice(index, 1);
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const reads: [string, string, string, unknown?][] = [
	["bulk object type metadata", "POST", "/phonograph2/api/objects/registry/bulk/objectTypes/metadata", [typeId]],
	["bulk relation metadata", "POST", "/phonograph2/api/objects/registry/bulk/relations/metadata", [linkId]],
	["single relation metadata", "GET", `/phonograph2/api/objects/registry/relations/${linkId}`],
	["object type schema", "GET", `/phonograph2/api/objects/types/${typeId}`],
];

describe("phonograph2 ontology registry", () => {
	test("the owner reads their own registrations", async () => {
		for (const [, method, path, body] of reads)
			expect(await leaks(await call(owner, method, path, body), typeId)).toBe(true);
	});

	for (const [name, method, path, body] of reads)
		test(`${name} hides registrations from users without read access`, async () => {
			expect(await leaks(await call(outsider, method, path, body), typeId)).toBe(false);
			expect(await leaks(await call(member, method, path, body), typeId)).toBe(false);
		});
});
