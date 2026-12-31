import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let alice: CurrentUser;
let bob: CurrentUser;
let liveRid = "";

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: await response.text() };
};

beforeAll(async () => {
	await loadServices();
	const a = await createUser({ username: `ml-alice-${suffix}` });
	const b = await createUser({ username: `ml-bob-${suffix}` });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`ml-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`ml-org-b-${suffix}`).rid, [b.id]);
	const created = await call(alice, "POST", "/foundry-ml-live/api/liveDeployments", {
		name: `alice-private-${suffix}`,
		modelRid: `ri.models.main.model.ml-${suffix}`,
		replicas: 1,
	});
	expect(created.status).toBe(200);
	liveRid = JSON.parse(created.body).liveDeploymentRid;
});

test("another org cannot see or drive a live deployment", async () => {
	const own = await call(alice, "GET", `/foundry-ml-live/api/liveDeployments/${liveRid}`);
	expect(own.status).toBe(200);
	const list = await call(bob, "GET", "/foundry-ml-live/api/liveDeployments");
	expect(list.body).not.toContain(`alice-private-${suffix}`);
	const read = await call(bob, "GET", `/foundry-ml-live/api/liveDeployments/${liveRid}`);
	expect(read.body).not.toContain(`alice-private-${suffix}`);
	const stop = await call(bob, "POST", `/foundry-ml-live/api/liveDeployments/${liveRid}/stop`);
	expect(stop.status).toBeGreaterThanOrEqual(400);
	const del = await call(bob, "DELETE", `/foundry-ml-live/api/liveDeployments/${liveRid}`);
	expect(del.status).toBeGreaterThanOrEqual(400);
	const infer = await call(bob, "POST", `/foundry-ml-live/api/inference/transform/${liveRid}/v2`, { rows: [{ a: 1 }] });
	expect(infer.status).toBeGreaterThanOrEqual(400);
	const conjure = await call(bob, "GET", `/foundry-ml-live/api/deployment/${liveRid}/status`);
	expect(conjure.status).toBeGreaterThanOrEqual(400);
	const still = await call(alice, "GET", `/foundry-ml-live/api/liveDeployments/${liveRid}`);
	expect(still.status).toBe(200);
});

test("listing codegen deployments of an ontology hides other orgs' deployments", async () => {
	const made = await call(alice, "POST", "/foundry-ml-live/api/deployment", {
		modelRid: `ri.models.main.model.cg-${suffix}`,
		ontologyBinding: `ri.ontology.main.ontology.o-${suffix}`,
	});
	expect(made.status).toBe(200);
	const conjureRid = JSON.parse(made.body).liveRid;
	const byOntology = await call(bob, "GET", `/foundry-ml-live/api/deployment/codegen-deployments/ri.ontology.main.ontology.o-${suffix}`);
	expect(byOntology.body).not.toContain(conjureRid);
	const meta = await call(bob, "POST", "/foundry-ml-live/api/deployment/codegen-metadata", [conjureRid]);
	expect(meta.body).not.toContain("codegenApiName");
	expect(meta.body).not.toContain(`ri.ontology.main.ontology.o-${suffix}`);
	const byModel = await call(bob, "GET", `/foundry-ml-live/api/deployment/model/ri.models.main.model.cg-${suffix}`);
	expect(byModel.body).not.toContain(conjureRid);
});
