import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const names = [`maint-a-${suffix}`, `maint-b-${suffix}`];
const [first, second] = names.map((name) => `ri.ontology.main.object-type.${name}`);
const dataset = `ri.foundry.main.dataset.${names[0]}`;
const ontologyRid = `ri.ontology.main.ontology.${suffix}`;
let alice: CurrentUser;
let bob: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/objects-data-funnel/api/maintenance${path}`);
	const request = new Request(url, { method, headers: { "content-type": "application/json" }, body: value === undefined ? undefined : JSON.stringify(value) });
	const response = await userContext.run(user, () => dispatch(request, url, url.pathname));
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, body: await response.json() };
};

const packetOf = async (objectTypeRid: string) =>
	(await call(alice, "POST", "/debug-packet", { objectTypeRid })).body.diagnostic;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `maint-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `maint-bob-${suffix}`, isAdmin: false });
	alice = { id: a.id, username: a.username, displayName: a.username, email: "", isAdmin: false } as CurrentUser;
	bob = { id: b.id, username: b.username, displayName: b.username, email: "", isAdmin: false } as CurrentUser;
	setOrganizationMembers(createOrganization(`maint-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`maint-org-b-${suffix}`).rid, [b.id]);
	const now = new Date().toISOString();
	const project = `ri.compass.main.folder.maint-${suffix}`;
	resources.push({ rid: project, name: `maint-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: now, updatedAt: now });
	for (const name of names) {
		const datasetRid = `ri.foundry.main.dataset.${name}`;
		const transactionRid = `ri.foundry-catalog.main.transaction.${name}`;
		resources.push({ rid: datasetRid, name, type: "dataset", parent: project, createdBy: a.id, createdAt: now, updatedAt: now });
		branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${name}`, datasetRid, parentBranchId: null, createdAt: now });
		transactions.push({ rid: transactionRid, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
		const content = "id,label\n1,one\n2,two\n";
		files.push({ path: "part-0.csv", datasetRid, transactionRid, sizeBytes: content.length, content });
		schemas.push({ datasetRid, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: true }, { name: "label", type: "STRING", nullable: true }] });
	}
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: a.id } }];
	await loadServices();
});

afterAll(() => {
	delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
});

test("the client's migration union moves every listed object type and reads back", async () => {
	expect((await packetOf(first)).storageSystem).toBe("ALTA");
	const moved = await call(alice, "POST", "/migrate-storage-system", { type: "migrateToFoundationDb", migrateToFoundationDb: { objectTypeRids: [first, second] } });
	expect(moved.status).toBe(200);
	expect((await packetOf(first)).storageSystem).toBe("FOUNDATION_DB");
	expect((await packetOf(second)).storageSystem).toBe("FOUNDATION_DB");
	await call(alice, "POST", "/migrate-storage-system", { type: "migrateToAlta", migrateToAlta: { objectTypeRids: [second] } });
	expect((await packetOf(first)).storageSystem).toBe("FOUNDATION_DB");
	expect((await packetOf(second)).storageSystem).toBe("ALTA");
});

test("a migration naming an unknown type changes nothing", async () => {
	const before = (await packetOf(second)).storageSystem;
	const refused = await call(alice, "POST", "/migrate-storage-system", { type: "migrateToFoundationDb", migrateToFoundationDb: { objectTypeRids: [second, "ri.ontology.main.object-type.absent"] } });
	expect(refused.status).toBe(404);
	expect((await packetOf(second)).storageSystem).toBe(before);
});

test("replace and rebuild index the backing rows", async () => {
	expect((await call(alice, "POST", "/replace-pipeline", { objectTypeRid: first })).body.status.objectsIndexed).toBe(2);
	expect((await call(alice, "POST", "/rebuild-changelog", { objectTypeRid: first })).body.status.lastRun.added).toBe(2);
	expect((await packetOf(first)).indexedKeys).toBe(2);
});

test("a user without access cannot read or change the pipeline", async () => {
	const rid = `ri.foundry-catalog.main.transaction.open-${suffix}`;
	transactions.push({ rid, datasetRid: dataset, branchId: "master", status: "OPEN", type: "APPEND", startedAt: new Date().toISOString(), closedAt: null });
	const attempts: [string, unknown][] = [
		["/debug-packet", { objectTypeRid: first }],
		["/abort-transactions", { objectTypeRid: first }],
		["/replace-pipeline", { objectTypeRid: first }],
		["/rebuild-changelog", { objectTypeRid: first }],
		["/migrate-storage-system", { type: "migrateToAlta", migrateToAlta: { objectTypeRids: [first] } }],
	];
	for (const [path, value] of attempts) expect([403, 404]).toContain((await call(bob, "POST", path, value)).status);
	expect(transactions.find((txn) => txn.rid === rid)?.status).toBe("OPEN");
	expect((await packetOf(first)).storageSystem).toBe("FOUNDATION_DB");
	const aborted = await call(alice, "POST", "/abort-transactions", { objectTypeRid: first });
	expect(aborted.body.abortedTransactionRids).toEqual([rid]);
	expect(transactions.find((txn) => txn.rid === rid)?.status).toBe("ABORTED");
});

test("only an admin sets the ontology default", async () => {
	const update = { type: "migrateOntologyToFoundationDb", migrateOntologyToFoundationDb: { ontologyRid } };
	const path = `/get-default-ontology-storage-system/${ontologyRid}`;
	expect((await call(bob, "POST", "/update-default-ontology-storage-system", update)).status).toBe(403);
	expect((await call(fallbackUser, "GET", path)).body).toBe("ALTA");
	expect((await call({ ...fallbackUser, isAdmin: true }, "POST", "/update-default-ontology-storage-system", update)).status).toBe(200);
	expect((await call(fallbackUser, "GET", path)).body).toBe("FOUNDATION_DB");
});

test("dry run returns the eligibility maps the fast edits screen reads", async () => {
	const admin = { ...fallbackUser, isAdmin: true };
	const { status, body } = await call(admin, "POST", "/migrate-ontology-storage-system/dry-run", { type: "migrateOntologyToFoundationDb", migrateOntologyToFoundationDb: { ontologyRid } });
	expect(status).toBe(200);
	const [uid] = body.ridToUid[first];
	expect(body.uidToEligibility[uid].errors).toEqual([]);
	expect(body.changes.find((change: { objectTypeRid: string }) => change.objectTypeRid === first).to).toBe("FOUNDATION_DB");
});
