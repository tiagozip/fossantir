import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources, schemas } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.ul-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.ul-a-${suffix}`;
const typeName = `ul_a_${suffix}`;
const typeRid = `ri.ontology.main.object-type.${typeName}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });

const call = (user: CurrentUser, method: string, path: string, input: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost/ai-fde/api${path}`);
		const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), url, url.pathname);
		if (!response) throw new Error(`unhandled ${path}`);
		return response;
	});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `ul-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `ul-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	const orgA = createOrganization(`ul-org-a-${suffix}`);
	const orgB = createOrganization(`ul-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id]);
	setOrganizationMembers(orgB.rid, [b.id]);
	const now = new Date().toISOString();
	resources.push({ rid: projectA, name: `ul-a-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: now, updatedAt: now });
	resources.push({ rid: datasetA, name: typeName, type: "dataset", parent: projectA, createdBy: a.id, createdAt: now, updatedAt: now });
	schemas.push({ datasetRid: datasetA, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: true }] });
	state.roleGrants[projectA] = [{ role: "compass:manage", principal: { type: "USER", id: a.id } }];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("usage search hides events for object types the caller cannot read", async () => {
	await call(alice, "POST", "/usage/reportUsageMetadata", { events: [{ objectTypeRid: typeRid, ontologyEntity: { type: "objectType", objectType: typeRid }, usageType: "READ", userAgent: `ua-${suffix}`, day: "2026-11-15", count: 7 }] });
	const own = await (await call(alice, "PUT", "/usage/search/getUsage", { userAgents: [`ua-${suffix}`] })).json();
	expect(own.usagePerDay["2026-11-15"]).toBe(7);
	const leak = await (await call(bob, "PUT", "/usage/search/getUsage", { userAgents: [`ua-${suffix}`] })).json();
	expect(Object.keys(leak.topUsageByUser)).not.toContain(alice.id);
	expect(leak.usagePerDay["2026-11-15"]).toBeUndefined();
	const v2 = await (await call(bob, "PUT", "/usage/search/getUsageV2", { ontologyEntityIdentifiers: { type: "objectTypeRids", objectTypeRids: [] }, userAgents: [`ua-${suffix}`] })).json();
	expect(Object.keys(v2.topUsageByObjectType)).not.toContain(typeRid);
	const search = await (await call(bob, "PUT", "/usage/search", { userAgents: [`ua-${suffix}`] })).json();
	expect(search.actionTypeUsage).toEqual([]);
});

test("object type ids from another organization stay hidden", async () => {
	const own = await (await call(alice, "POST", "/experimental/ontology/getAllCurrentObjectTypeIds", { ontologyRid: "ri.ontology.main.ontology.fossantir" })).json();
	expect(own.objectTypeIds).toContain(typeName);
	const foreign = await (await call(bob, "POST", "/experimental/ontology/getAllCurrentObjectTypeIds", { ontologyRid: "ri.ontology.main.ontology.fossantir" })).json();
	expect(foreign.objectTypeIds).not.toContain(typeName);
});
