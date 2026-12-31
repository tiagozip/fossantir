import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const base = "/quiver/api/artifact";
let owner: CurrentUser;
let outsider: CurrentUser;

const call = (user: CurrentUser, method: string, path: string, data?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${path}`);
		const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return { status: response.status, data: response.status === 204 ? null : await response.json() };
	});

beforeAll(async () => {
	await loadServices();
	const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
	owner = as(await createUser({ username: `art-owner-${suffix}` }));
	outsider = as(await createUser({ username: `art-outsider-${suffix}` }));
});

test("renaming through store requests keeps the rest of the artifact", async () => {
	const id = `artifact-rename-${suffix}`;
	await call(owner, "POST", `${base}/store_many`, { artifacts: [{ id, type: "matrix", name: "Before", description: "kept", tags: ["one"] }] });
	const request = { addRelations: {}, removeRelations: {}, removeRelationTypes: [], addObjectIds: ["object-1"], removeObjectIds: [], removeTags: ["one"], tags: ["two"], applyIf: { always: {}, type: "always" }, artifactId: id };
	expect((await call(outsider, "POST", `${base}/store_many`, { requests: [{ ...request, name: "Hijacked" }] })).status).toBe(403);
	expect((await call(owner, "POST", `${base}/store_many`, { requests: [{ ...request, name: "After" }] })).status).toBe(204);
	const { data: loaded } = await call(owner, "GET", `${base}/load/${id}`);
	expect(loaded).toMatchObject({ artifactId: id, artifactGid: id, name: "After", type: "matrix", description: "kept", tags: ["two"], objectIds: ["object-1"] });
	expect((await call(owner, "POST", `${base}/store_many`, { requests: [{ ...request, name: "Conditional", applyIf: { type: "revision", revision: {} } }] })).status).toBe(400);
	expect((await call(owner, "GET", `${base}/load/${id}`)).data.name).toBe("After");
});

test("security lookups return the shape and namespace the client reads, only for readable artifacts", async () => {
	const id = `artifact-security-${suffix}`;
	await call(owner, "POST", `${base}/store_many`, { artifacts: [{ id, type: "matrix", name: "Secured", gatekeeperRid: `ri.gatekeeper.main.node.${suffix}` }] });
	expect((await call(owner, "PUT", `${base}/add-namespace`, [id])).status).toBe(204);
	expect((await call(owner, "GET", `${base}/load/${id}`)).data.security.mandatorySecurity2.namespace).toBeString();
	expect((await call(owner, "PUT", `${base}/gatekeeper-rids`, { artifactIds: [id] })).data).toEqual({ gatekeeperRidByArtifactId: { [id]: `ri.gatekeeper.main.node.${suffix}` } });
	expect((await call(outsider, "PUT", `${base}/gatekeeper-rids`, { artifactIds: [id] })).data).toEqual({ gatekeeperRidByArtifactId: {} });
	expect((await call(owner, "GET", `${base}/authorization/${id}`)).data).toBe(`ri.gatekeeper.main.node.${suffix}`);
	expect((await call(outsider, "GET", `${base}/authorization/${id}`)).status).toBe(404);
});

test("artifacts expose only the caller's own categories, as a list", async () => {
	const id = `artifact-categories-${suffix}`;
	await call(owner, "POST", `${base}/store_many`, { artifacts: [{ id, type: "matrix", name: `Categorised ${suffix}`, permissions: { [owner.id]: ["compass:view", "compass:edit"], [outsider.id]: ["compass:view"] } }] });
	await call(owner, "PUT", `${base}/user-categories`, { artifactGid: id, userCategories: ["favorite"] });
	expect((await call(owner, "GET", `${base}/load/${id}`)).data.userCategories).toEqual(["favorite"]);
	expect((await call(outsider, "GET", `${base}/load/${id}`)).data.userCategories).toEqual([]);
	const found = (await call(owner, "PUT", `${base}/search`, { query: `categorised ${suffix}` })).data.artifacts;
	expect(found).toHaveLength(1);
	expect(found[0]).toMatchObject({ artifactGid: id, userCategories: ["favorite"] });
	expect((await call(outsider, "PUT", `${base}/load_many`, [id])).data.artifacts[id].userCategories).toEqual([]);
});

test("published quiver artifacts load in bulk with a schema version, and contour provenance updates persist", async () => {
	const versions = "/quiver/api/artifacts/v1";
	const { data: created } = await call(owner, "POST", versions, { name: `Template ${suffix}`, metadata: { type: "templateMetadata", templateMetadata: {} } });
	const value = { type: "canvasTemplateValue", canvasTemplateValue: { serializedMap: {} } };
	const { data: published } = await call(owner, "POST", `${versions}/${created.id}/publish`, { value });
	expect((await call(owner, "GET", `${versions}/${created.id}`)).data.artifact.schemaVersion).toMatch(/^\d+\.\d+\.\d+$/);
	const bulk = (await call(owner, "POST", `${versions}/bulk/latest`, { artifactRids: [created.id] })).data.artifacts;
	expect(bulk[created.id]).toMatchObject({ artifactRid: created.id, artifactVersion: published.version, value });
	expect((await call(owner, "GET", `${base}/load/${created.id}`)).data.name).toBe(`Template ${suffix}`);
	const provenance = `/contour/api/artifacts/v1/${created.id}/version/${published.version}/provenance`;
	expect((await call(owner, "PUT", provenance, { source: "contour" })).status).toBe(204);
	expect((await call(owner, "GET", `${versions}/${created.id}/versions/${published.version}`)).data.provenance).toEqual({ source: "contour" });
	expect((await call(owner, "PUT", provenance.replace(/version\/[^/]+/, "version/99"), { source: "contour" })).status).toBe(404);
});
