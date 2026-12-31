import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, deleteOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const typeId = `bounds-${suffix}`;
const project = `ri.compass.main.folder.${typeId}`;
const bobProject = `ri.compass.main.folder.${typeId}-bob`;
const dataset = `ri.foundry.main.dataset.${typeId}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let bob: CurrentUser;
let carol: CurrentUser;
let admin: CurrentUser;
let organizations: string[] = [];

const userOf = async (name: string, isAdmin = false): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin });
	return { id, username, displayName: username, email: "", isAdmin };
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	alice = await userOf("bounds-alice");
	bob = await userOf("bounds-bob");
	carol = await userOf("bounds-carol");
	admin = await userOf("bounds-admin", true);
	organizations = ["a", "b"].map((name) => createOrganization(`bounds-${name}-${suffix}`).rid);
	setOrganizationMembers(organizations[0], [alice.id, carol.id]);
	setOrganizationMembers(organizations[1], [bob.id]);
	const now = new Date().toISOString();
	const stamps = { createdAt: now, updatedAt: now };
	resources.push(
		{ rid: project, name: typeId, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: alice.id, ...stamps },
		{ rid: bobProject, name: `${typeId}-bob`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: bob.id, ...stamps },
		{ rid: dataset, name: typeId, type: "dataset", parent: project, createdBy: alice.id, ...stamps },
	);
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: true }] });
	const transactionRid = `ri.foundry.main.transaction.${typeId}`;
	transactions.push({ rid: transactionRid, datasetRid: dataset, branchId: "master", type: "SNAPSHOT", status: "COMMITTED", startedAt: now, closedAt: now });
	const content = "id\nclassified\n";
	files.push({ datasetRid: dataset, transactionRid, path: "part.csv", sizeBytes: content.length, content });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: alice.id } }];
	state.roleGrants[bobProject] = [{ role: "compass:manage", principal: { type: "USER", id: bob.id } }];
	await loadServices();
});

afterAll(() => {
	for (const rid of organizations) deleteOrganization(rid);
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("language models on a deployment follow access to its container", async () => {
	const container = await (await call(alice, "POST", "/foundry-container-service/api/containers", { name: "private host", parentRid: project, parentFolderRid: project })).json();
	const { deploymentRid } = await (await call(alice, "POST", "/foundry-container-service/api/containers/agent-deployment", { containerRid: container.rid })).json();
	const base = `/foundry-container-service/api/deployments/${deploymentRid}/lms/models`;
	const model = `ri.language-model-service.main.language-model.${suffix}`;
	expect((await call(alice, "POST", `${base}/${model}`)).status).toBe(204);
	for (const user of [bob, carol]) {
		expect([403, 404]).toContain((await call(user, "GET", base)).status);
		expect([403, 404]).toContain((await call(user, "POST", `${base}/${model}-other`)).status);
		expect([403, 404]).toContain((await call(user, "DELETE", `${base}/${model}`)).status);
	}
	expect(await (await call(alice, "GET", base)).json()).toEqual({ models: [model] });
});

test("managed store settings of an organization change only by an administrator", async () => {
	const path = `/marketplace/api/marketplaces/managedStoresSettings/ri.multipass..organization.${suffix}`;
	expect((await call(admin, "POST", path, { enabledStores: ["FOUNDRY_RULES_STORE"] })).status).toBe(204);
	expect((await call(bob, "POST", path, { enabledStores: [] })).status).toBe(403);
	expect(await (await call(admin, "GET", path)).json()).toEqual({ enabledStores: ["FOUNDRY_RULES_STORE"] });
});

test("a store in a folder is hidden from users without access and editable only by its owners", async () => {
	const input = { name: "Private catalogue", parentRid: project, markings: [], definition: { type: "local", local: {} } };
	const { marketplaceRid } = await (await call(alice, "POST", "/marketplace/api/marketplaces", input)).json();
	const path = `/marketplace/api/marketplaces/${marketplaceRid}`;
	expect((await call(alice, "PUT", `${path}/metadata`, { categories: ["Finance"] })).status).toBe(200);
	const bulk = `/marketplace/api/marketplaces/bulk?${new URLSearchParams({ marketplaceBulkRequest: JSON.stringify({ marketplaceRids: [marketplaceRid] }) })}`;
	expect(await (await call(alice, "GET", bulk)).json()).toEqual({ [marketplaceRid]: { marketplaceRid, ...input } });
	for (const user of [bob, carol]) {
		expect(await (await call(user, "GET", bulk)).text()).not.toContain("Private catalogue");
		expect([403, 404]).toContain((await call(user, "GET", path)).status);
		expect([403, 404]).toContain((await call(user, "GET", `${path}/metadata`)).status);
		expect([403, 404]).toContain((await call(user, "PUT", `${path}/metadata`, { categories: ["Defaced"] })).status);
	}
	expect(await (await call(alice, "GET", `${path}/metadata`)).json()).toEqual({ categories: ["Finance"] });
});

test("shared store metadata cannot be rewritten by a user who does not own the store", async () => {
	const { marketplaceRid } = await (await call(admin, "POST", "/marketplace/api/marketplaces", { name: "Shared", definition: { type: "local", local: {} } })).json();
	const path = `/marketplace/api/marketplaces/${marketplaceRid}/metadata`;
	expect((await call(admin, "PUT", path, { categories: ["Shared"] })).status).toBe(200);
	expect((await call(bob, "PUT", path, { categories: ["Defaced"] })).status).toBe(403);
	expect(await (await call(bob, "GET", path)).json()).toEqual({ categories: ["Shared"] });
});

test("a writeback dataset cannot copy an object type the caller cannot edit", async () => {
	const request = (parentRid: string, objectType: string) => ({ objectType, outputConfiguration: { type: "dataset", dataset: { parentRid, name: `copy-${suffix}` } } });
	const path = "/objects-writeback/api/writeback/datasets";
	for (const objectType of [typeId, `ri.ontology.main.object-type.${typeId}`])
		expect([403, 404]).toContain((await call(bob, "POST", path, request(bobProject, objectType))).status);
	expect(files.filter((file) => file.content.includes("classified"))).toHaveLength(1);
	const created = await call(alice, "POST", path, request(project, typeId));
	expect(created.status).toBe(200);
	const { rid } = await created.json();
	expect(files.find((file) => file.datasetRid === rid)?.content).toContain("classified");
	const own = transactions.find((transaction) => transaction.datasetRid === rid);
	const info = await (await call(alice, "GET", `${path}/${rid}/transaction/${own?.rid}/info`)).json();
	expect(info.transactionRid).toBe(own?.rid);
	expect((await call(alice, "GET", `${path}/${rid}/transaction/ri.foundry.main.transaction.${typeId}/info`)).status).toBe(404);
});

test("a pinned object reads back per object type and only editors can pin", async () => {
	const base = `/hubble-server/api/object-views/v8/configuration/ri.ontology.main.object-type.${typeId}`;
	const objectRid = `ri.phonograph2-objects.main.object.${typeId}.classified`;
	expect((await (await call(alice, "GET", `${base}/get-pinned-object`)).json()).objectRid).toBeNull();
	expect((await call(alice, "PUT", `${base}/set-pinned-object`, { objectRid })).status).toBe(200);
	expect((await (await call(alice, "GET", `${base}/get-pinned-object`)).json()).objectRid).toBe(objectRid);
	expect([403, 404]).toContain((await call(bob, "PUT", `${base}/set-pinned-object`, { objectRid: null })).status);
	expect([403, 404]).toContain((await call(bob, "GET", `${base}/get-pinned-object`)).status);
	expect((await call(alice, "PUT", `${base}/set-pinned-object`, {})).status).toBe(400);
	expect((await call(alice, "PUT", `${base}/set-pinned-object`, { objectRid: null })).status).toBe(200);
	expect((await (await call(alice, "GET", `${base}/get-pinned-object`)).json()).objectRid).toBeNull();
});
