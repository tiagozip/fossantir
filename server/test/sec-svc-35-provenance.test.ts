import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { setDependencies, explicitEdges } from "../lib/dependency-graph";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.pv-a-${suffix}`;
const projectB = `ri.compass.main.folder.pv-b-${suffix}`;
const datasetA = `ri.foundry.main.dataset.pv-a-${suffix}`;
const datasetB = `ri.foundry.main.dataset.pv-b-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

let alice: CurrentUser;
let viewer: CurrentUser;
let bob: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown, pad = 0) => {
	const url = new URL(`http://localhost${path}`);
	const text = data === undefined ? undefined : JSON.stringify(pad ? { ...(data as object), padding: "x".repeat(pad) } : data);
	const req = new Request(url, {
		method,
		headers: text === undefined ? {} : { "content-type": "application/json", "content-length": String(text.length) },
		body: text,
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	alice = as(await createUser({ username: `pv-alice-${suffix}`, isAdmin: false }));
	viewer = as(await createUser({ username: `pv-viewer-${suffix}`, isAdmin: false }));
	bob = as(await createUser({ username: `pv-bob-${suffix}`, isAdmin: false }));
	const time = new Date().toISOString();
	const put = (rid: string, type: "compass-project" | "dataset", parent: string, owner: CurrentUser) =>
		resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy: owner.id, createdAt: time, updatedAt: time });
	put(projectA, "compass-project", "ri.compass.main.folder.0", alice);
	put(datasetA, "dataset", projectA, alice);
	put(projectB, "compass-project", "ri.compass.main.folder.0", bob);
	put(datasetB, "dataset", projectB, bob);
	state.roleGrants[projectA] = [
		{ role: "compass:manage", principal: { type: "USER", id: alice.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	state.roleGrants[projectB] = [{ role: "compass:manage", principal: { type: "USER", id: bob.id } }];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a read-only viewer cannot rewrite dependencies, locators or metadata of a resource", async () => {
	await setDependencies(datasetA, [{ rid: datasetB }]);
	const register = await call(viewer, "POST", "/provenance/api/provenance/dependencies/register", { resourceId: datasetA, dependencies: [] });
	expect(register.status).toBeGreaterThanOrEqual(400);
	expect(explicitEdges().some((edge) => edge.dependent === datasetA && edge.dependency === datasetB)).toBe(true);

	const batch = await call(viewer, "POST", "/provenance/api/provenance/batch/dependencies/register", [{ resourceId: datasetA, dependencies: [] }]);
	expect(batch.status).toBeGreaterThanOrEqual(400);

	const meta = await call(viewer, "POST", `/provenance/api/provenance/resources/${datasetA}/metadata`, { planted: true });
	expect(meta.status).toBeGreaterThanOrEqual(400);

	const locator = await call(viewer, "POST", "/provenance/api/provenance/resources/register", { resourceId: datasetA, containerRid: projectA, metadata: { planted: true } });
	expect(locator.status).toBeGreaterThanOrEqual(400);
	const read = await call(viewer, "GET", `/provenance/api/provenance/resources/${datasetA}`);
	expect(await read.text()).not.toContain("planted");
});

test("the same writes are refused when the body is too large for the entry guard", async () => {
	const register = await call(viewer, "POST", "/provenance/api/provenance/dependencies/register", { resourceId: datasetA, dependencies: [] }, 1_100_000);
	expect(register.status).toBeGreaterThanOrEqual(400);
	expect(explicitEdges().some((edge) => edge.dependent === datasetA && edge.dependency === datasetB)).toBe(true);
	const stranger = await call(bob, "POST", "/provenance/api/provenance/resources/register", { resourceId: datasetA, metadata: { planted: true } }, 1_100_000);
	expect(stranger.status).toBeGreaterThanOrEqual(400);
});

test("the lineage graph does not name resources the caller cannot read", async () => {
	await setDependencies(datasetA, [{ rid: datasetB }]);
	const graph = await call(alice, "POST", "/provenance/api/provenance/resources/graph", { type: "upstreamRequest", upstreamRequest: { rootResources: [datasetA] } });
	expect(graph.status).toBe(200);
	const text = await graph.text();
	expect(text).not.toContain(datasetB);
	const big = await call(alice, "POST", "/provenance/api/provenance/resources/graph", { type: "upstreamRequest", upstreamRequest: { rootResources: [datasetA] } }, 1_100_000);
	expect(await big.text()).not.toContain(datasetB);
	const listed = await call(alice, "GET", `/provenance/api/provenance/dependencies/${datasetA}`);
	expect(await listed.text()).not.toContain(datasetB);
});

test("the graph of a resource the caller cannot read is refused even with a large body", async () => {
	const graph = await call(alice, "POST", "/provenance/api/provenance/resources/graph", { type: "upstreamRequest", upstreamRequest: { rootResources: [datasetB] } }, 1_100_000);
	expect(graph.status).toBeGreaterThanOrEqual(400);
});
