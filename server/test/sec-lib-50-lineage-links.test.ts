import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { setDependencies } from "../lib/dependency-graph";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.ll-a-${suffix}`;
const projectB = `ri.compass.main.folder.ll-b-${suffix}`;
const datasetA = `ri.foundry.main.dataset.ll-a-${suffix}`;
const datasetB = `ri.foundry.main.dataset.ll-b-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const resource = (rid: string, type: Resource["type"], parent: string, createdBy: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy, createdAt: now, updatedAt: now } as Resource);
};

const post = async (user: CurrentUser, path: string, data: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
	const response = await userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}"));
	return { status: response.status, text: await response.text() };
};

let alice: CurrentUser;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `ll-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `ll-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	setOrganizationMembers(createOrganization(`ll-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`ll-org-b-${suffix}`).rid, [b.id]);
	resource(projectA, "compass-project", "ri.compass.main.folder.0", a.id);
	resource(datasetA, "dataset", projectA, a.id);
	resource(projectB, "compass-project", "ri.compass.main.folder.0", b.id);
	resource(datasetB, "dataset", projectB, b.id);
	await setDependencies(datasetA, [{ rid: datasetB }]);
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("monocle link responses do not reveal datasets in another organization", async () => {
	for (const route of ["/links", "/links/graphV3", "/links/source"]) {
		const result = await post(alice, `/monocle/api${route}`, { resourceIdentifiers: [datasetA] });
		expect(result.status).toBe(200);
		expect(result.text).toContain(datasetA);
		expect(result.text).not.toContain(datasetB);
	}
});

test("monocle graph traversals do not reveal datasets in another organization", async () => {
	for (const route of ["/links/hierarchyV3", "/links/intersectionV3", "/links/downstreamObjectsV3"]) {
		const result = await post(alice, `/monocle/api${route}`, { resourceIdentifiers: [datasetA], type: "ANCESTORS" });
		expect(result.status).toBe(200);
		expect(result.text).not.toContain(datasetB);
	}
});
