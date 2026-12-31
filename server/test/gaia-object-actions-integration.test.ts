import { afterAll, beforeAll, expect, test } from "bun:test";
import { applyGaiaObjectAction, discoverGaiaObjectActions, GaiaReadbackError, validateGaiaObjectAction } from "../../web/gotham/gaia-object-actions";
import { pg } from "../db";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { registerExtraSeed } from "../lib/seed-extra";
import { files, flush, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { settleActionWrites } from "../services/objects-writeback";

const suffix = crypto.randomUUID().slice(0, 8);
const originalFetch = globalThis.fetch;
const previousAuth = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const base = "/api/v2/ontologies/fossantir";
const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(path, "http://localhost");
	const request = new Request(url, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
	return (await dispatch(request, url, url.pathname)) ?? new Response("unhandled", { status: 599 });
};

beforeAll(async () => {
	registerExtraSeed();
	await loadServices();
	globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
		const request = new Request(url, init);
		return dispatch(request, url, url.pathname).then(response => response ?? new Response("unhandled", { status: 599 }));
	}) as typeof fetch;
});

afterAll(() => {
	globalThis.fetch = originalFetch;
	if (previousAuth === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previousAuth;
});

test("discover, validate, apply and read back typed point and polygon actions", async () => {
	const candidates = await discoverGaiaObjectActions();
	const point = candidates.find(item => item.objectType.apiName === "map_points");
	const shape = candidates.find(item => item.objectType.apiName === "map_shapes");
	expect(candidates.some(item => ["airports", "flights", "tracked_assets", "areas_of_interest"].includes(item.objectType.apiName))).toBe(false);
	expect(point?.geometryType).toBe("geopoint");
	expect(shape?.geometryType).toBe("geoshape");
	if (!point || !shape) throw new Error("missing seeded creatable geo actions");
	expect(point.geometryProperty).toBe("geometry");
	expect(point.create.geometryParameter).toBe("geometry");
	expect(point.modify?.objectParameter).toBe("objectRid");
	const id = `point-${suffix}`;
	const input = { geometry: { kind: "point" as const, vertices: [[-122.4, 37.8] as [number, number]] }, parameters: { id, name: "Created point" } };
	expect((await validateGaiaObjectAction(point, input)).result).toBe("VALID");
	expect((await call("GET", `${base}/objects/map_points/${id}`)).status).toBe(404);
	const created = await applyGaiaObjectAction(point, input);
	expect(created.object.geometry).toEqual({ type: "Point", coordinates: [-122.4, 37.8] });
	expect(created.object.name).toBe("Created point");
	const edited = await applyGaiaObjectAction(point, { ...input, primaryKey: id, parameters: { name: "Moved point" }, geometry: { kind: "point", vertices: [[4, 5]] } });
	expect(edited.object.geometry).toEqual({ type: "Point", coordinates: [4, 5] });
	expect(edited.object.name).toBe("Moved point");
	const polygon = { kind: "polygon" as const, vertices: [[0, 0], [1, 0], [1, 1]] as [number, number][] };
	const result = await applyGaiaObjectAction(shape, { geometry: polygon, parameters: { id: `shape-${suffix}`, name: "Boundary" } });
	expect(result.object.geometry).toEqual({ type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] });
	await settleActionWrites();
	await flush();
	const records = await pg`select parameters from action_records where parameters->>'id' = ${id}`;
	expect(records.length).toBeGreaterThan(0);
	const pointFile = files.find(file => file.datasetRid === "ri.foundry.main.dataset.map_points");
	expect(pointFile?.content).toContain("Moved point");
	const persisted = await pg`select content from files where dataset_rid = ${"ri.foundry.main.dataset.map_points"}`;
	expect(persisted.some(row => String(row.content).includes("Moved point"))).toBe(true);
});

test("committed readback failure is distinguished from an unapplied action", async () => {
	const action = (await discoverGaiaObjectActions()).find(item => item.objectType.apiName === "map_points");
	if (!action) throw new Error("missing seeded point action");
	const id = `readback-${suffix}`;
	const transport = globalThis.fetch;
	globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		if (String(input).includes(`/objects/map_points/${id}`)) return Promise.resolve(new Response(JSON.stringify({ errorName: "TemporaryReadFailure" }), { status: 503 }));
		return transport(input, init);
	}) as typeof fetch;
	try {
		let failure: unknown;
		try { await applyGaiaObjectAction(action, { geometry: { kind: "point", vertices: [[3, 4]] }, parameters: { id, name: "Committed once" } }); } catch (error) { failure = error; }
		expect(failure).toBeInstanceOf(GaiaReadbackError);
		expect((failure as GaiaReadbackError).committed).toBe(true);
		expect((failure as GaiaReadbackError).edits).toEqual([{ type: "addObject", objectType: "map_points", primaryKey: id }]);
	} finally { globalThis.fetch = transport; }
	const response = await call("GET", `${base}/objects/map_points/${id}`);
	expect(response.status).toBe(200);
	expect((await response.json()).geometry).toEqual({ type: "Point", coordinates: [3, 4] });
});

test("server rejects malformed spatial values without creating an object", async () => {
	const id = `invalid-${suffix}`;
	const parameters = { id, name: "Invalid point", geometry: { type: "Point", coordinates: [181, 0] } };
	const validation = await call("POST", `${base}/actions/create-map_points/validate`, { parameters });
	expect((await validation.json()).result).toBe("INVALID");
	const applied = await call("POST", `${base}/actions/create-map_points/apply`, { parameters });
	expect(applied.status).toBe(400);
	expect((await call("GET", `${base}/objects/map_points/${id}`)).status).toBe(404);
});

test("server requires the seeded creation name and geometry before writing", async () => {
	for (const missing of ["name", "geometry"] as const) {
		const parameters: Record<string, unknown> = { id: `required-${missing}-${suffix}`, name: "Required", geometry: { type: "Point", coordinates: [1, 2] } };
		delete parameters[missing];
		const validation = await call("POST", `${base}/actions/create-map_points/validate`, { parameters });
		const result = await validation.json();
		expect(result.result).toBe("INVALID");
		expect(result.parameters[missing].result).toBe("INVALID");
		expect((await call("POST", `${base}/actions/create-map_points/apply`, { parameters })).status).toBe(400);
		expect((await call("GET", `${base}/objects/map_points/${parameters.id}`)).status).toBe(404);
	}
});

test("a viewer sees no writable action and cannot execute one", async () => {
	const dataset = resources.find(item => item.name === "map_points" && item.type === "dataset");
	if (!dataset) throw new Error("missing points dataset");
	const priorParent = dataset.parent;
	const project = `ri.compass.main.folder.gaia-action-${suffix}`;
	const viewerAccount = await createUser({ username: `gaia-action-viewer-${suffix}` });
	const viewer: CurrentUser = { id: viewerAccount.id, username: viewerAccount.username, displayName: viewerAccount.username, email: "", isAdmin: false };
	const stamp = new Date().toISOString();
	resources.push({ rid: project, name: project, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: "admin", createdAt: stamp, updatedAt: stamp });
	state.roleGrants[project] = [{ role: "compass:view", principal: { type: "USER", id: viewer.id } }];
	dataset.parent = project;
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		await userContext.run(viewer, async () => {
			const actions = await discoverGaiaObjectActions();
			expect(actions.some(item => item.objectType.apiName === "map_points")).toBe(false);
			const readable = await call("GET", `${base}/objects/map_points/point-${suffix}`);
			expect(readable.status).toBe(200);
			const validation = await call("POST", `${base}/actions/create-map_points/validate`, { parameters: { id: `denied-${suffix}`, name: "Denied", geometry: { type: "Point", coordinates: [0, 0] } } });
			expect(validation.status).toBe(200);
			expect((await validation.json()).result).toBe("VALID");
			const response = await call("POST", `${base}/actions/create-map_points/apply`, { parameters: { id: `denied-${suffix}`, name: "Denied", geometry: { type: "Point", coordinates: [0, 0] } } });
			expect(response.status).toBe(403);
		});
		expect(files.find(file => file.datasetRid === dataset.rid)?.content).not.toContain(`denied-${suffix}`);
	} finally {
		dataset.parent = priorParent;
		delete state.roleGrants[project];
		resources.splice(resources.findIndex(resource => resource.rid === project), 1);
		if (previousAuth === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previousAuth;
	}
});
