import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvSet } from "../db";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources, schemas } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.pbs-${suffix}`;
const dataset = `ri.foundry.main.dataset.pbs-${suffix}`;
const syncRid = `ri.time-series-catalog.main.sync.pbs-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const bootstrap = (user: CurrentUser) => {
	const url = new URL("http://localhost/eddie/api/bootstrap-pipeline/time-series-backing-object");
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ syncRid, datasetRid: dataset, seriesIdColumn: "sensor", valueColumn: "reading", timeColumn: "time", newObjectTypeName: `Measurements ${suffix}`, newObjectTypeId: "measurements", ontologyRid: "ri.ontology.main.ontology.demo" }),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 200 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const o = await createUser({ username: `pbs-owner-${suffix}`, isAdmin: false });
	const v = await createUser({ username: `pbs-viewer-${suffix}`, isAdmin: false });
	owner = as(o);
	viewer = as(v);
	const now = new Date().toISOString();
	const add = (rid: string, type: Resource["type"], parent: string | null) => resources.push({ rid, name: rid, type, parent, createdBy: o.id, createdAt: now, updatedAt: now });
	add(project, "compass-project", "ri.compass.main.folder.0");
	add(dataset, "dataset", project);
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "sensor", type: "STRING", nullable: false }, { name: "reading", type: "DOUBLE", nullable: false }, { name: "time", type: "TIMESTAMP", nullable: false }] });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: o.id } },
		{ role: "compass:view", principal: { type: "USER", id: v.id } },
	];
	await kvSet("time-series-sync", "state", { syncs: { [syncRid]: { id: syncRid } }, runs: {} });
	await loadServices();
});

afterAll(() => {
	delete state.roleGrants[project];
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a viewer cannot plant a pipeline in a project they only read", async () => {
	const before = resources.filter((r) => r.type === "eddie-pipeline" && r.parent === project).length;
	expect((await bootstrap(viewer)).status).toBe(403);
	expect(resources.filter((r) => r.type === "eddie-pipeline" && r.parent === project).length).toBe(before);
});

test("an editor of the project can bootstrap", async () => {
	const response = await bootstrap(owner);
	expect(response.status).toBe(200);
	expect(resources.filter((r) => r.type === "eddie-pipeline" && r.parent === project).length).toBe(1);
});
