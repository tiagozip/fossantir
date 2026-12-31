import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
const suffix = crypto.randomUUID().slice(0, 8);
const t = `fun-a-${suffix}`;
let alice: CurrentUser; let bob: CurrentUser;
const as = (u: any): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });
const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	const r = await userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
	return { status: r.status, text: await r.text() };
};
beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `fun-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `fun-bob-${suffix}`, isAdmin: false });
	alice = as(a); bob = as(b);
	setOrganizationMembers(createOrganization(`fun-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`fun-org-b-${suffix}`).rid, [b.id]);
	const now = new Date().toISOString();
	const project = `ri.compass.main.folder.${t}`; const dataset = `ri.foundry.main.dataset.${t}`;
	resources.push({ rid: project, name: t, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: now, updatedAt: now });
	resources.push({ rid: dataset, name: t, type: "dataset", parent: project, createdBy: a.id, createdAt: now, updatedAt: now });
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${t}`, datasetRid: dataset, parentBranchId: null, createdAt: now });
	const txn = `ri.foundry-catalog.main.transaction.${t}`;
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,secret\n1,alice-secret\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: true }, { name: "secret", type: "STRING", nullable: true }] });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: a.id } }];
	await loadServices();
});
import { funnelMaintenance, settleIndexing } from "../services/objects-data-funnel";

afterAll(() => {
	delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
});

test("another organization cannot read a type's direct-write schema or reindex it", async () => {
	const typeRid = `ri.ontology.main.object-type.${t}`;
	const schemaPath = `/objects-data-funnel/api/direct/write/ri.ontology.main.direct-source.${t}/schema`;
	const own = await call(alice, "GET", schemaPath);
	expect(own.status).toBe(200);
	expect(own.text).toContain("fieldSchemaList");
	const foreign = await call(bob, "GET", schemaPath);
	expect([403, 404]).toContain(foreign.status);
	expect(foreign.text).not.toContain("fieldSchemaList");
	await call(alice, "POST", "/objects-data-funnel/api/indexing/reindex", { objectTypes: [{ rid: typeRid }] });
	await settleIndexing();
	const before = funnelMaintenance.statusOf(funnelMaintenance.defOf(typeRid) ?? funnelMaintenance.typeDefs().find((d) => d.id === t)!);
	const ran = await call(bob, "POST", "/objects-data-funnel/api/indexing/reindex", {});
	expect(ran.status).toBe(200);
	await settleIndexing();
	const after = funnelMaintenance.statusOf(funnelMaintenance.defOf(typeRid) ?? funnelMaintenance.typeDefs().find((d) => d.id === t)!);
	expect(after.lastIndexedAt).toBe(before.lastIndexedAt);
});
