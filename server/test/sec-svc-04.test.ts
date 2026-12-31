import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let owner: CurrentUser;
let outsider: CurrentUser;
const fallback: CurrentUser = { ...fallbackUser };

const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin,
	roles: [],
	directRoles: [],
	inheritedRoles: [],
});

const call = (user: CurrentUser, method: string, path: string, data?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${path}`);
		const req = new Request(url, {
			method,
			headers: data === undefined ? {} : { "content-type": "application/json" },
			body: data === undefined ? undefined : JSON.stringify(data),
		});
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});

beforeAll(async () => {
	await loadServices();
	owner = as(await createUser({ username: `sec04-owner-${suffix}` }));
	outsider = as(await createUser({ username: `sec04-outsider-${suffix}` }));
});

test("another user cannot read, overwrite or delete an artifact", async () => {
	const base = "/quiver/api/artifact";
	const id = `ri.quiver.main.artifact.sec04-${suffix}`;
	expect((await call(owner, "POST", `${base}/store_many`, { artifacts: [{ id, type: "dashboard", name: "Owner board", secret: "quarterly revenue" }] })).status).toBe(204);

	expect((await call(outsider, "GET", `${base}/load/${id}`)).status).toBe(404);
	expect(await (await call(outsider, "PUT", `${base}/load_many`, [id])).json()).toEqual({ artifacts: {} });
	expect(await (await call(outsider, "POST", "/quiver/api/artifacts/v1/bulk/latest", { artifactRids: [id] })).json()).toEqual({ artifacts: {} });
	expect((await call(outsider, "POST", `${base}/store_many`, { artifacts: [{ id, type: "dashboard", name: "Hijacked" }] })).status).toBe(403);
	expect((await call(outsider, "PUT", `${base}/add-namespace`, [id])).status).toBe(403);
	expect((await call(outsider, "PUT", `${base}/store-platform-status`, { artifactId: id, status: "BROKEN" })).status).toBe(404);
	expect((await call(outsider, "POST", `${base}/hard_delete`, [id])).status).toBe(403);

	const loaded = await (await call(owner, "GET", `${base}/load/${id}`)).json();
	expect(loaded.name).toBe("Owner board");
	expect((await call(owner, "POST", `${base}/hard_delete`, [id])).status).toBe(204);
});

test("another user cannot upload or delete drivers on a source they do not own", async () => {
	const { sources } = await import("../services/magritte-coordinator");
	const source = `ri.magritte.main.source.sec04-${suffix}`;
	const now = new Date().toISOString();
	sources.push({ rid: source, name: "db", description: "", parentRid: null, sourceType: "directory", config: {}, runtimePlatform: { type: "cloud", cloud: {} }, agentRids: [], createdBy: owner.id, createdAt: now, updatedAt: now });
	const upload = (user: CurrentUser, coordinate: string) =>
		userContext.run(user, async () => {
			const url = new URL(`http://localhost/magritte-coordinator/api/artifacts-drivers/driver/${source}/${coordinate}`);
			const req = new Request(url, { method: "PUT", body: new Uint8Array([80, 75, 3, 4]) });
			return (await dispatch(req, url, url.pathname)) as Response;
		});
	const list = async (user: CurrentUser) =>
		(await (await call(user, "GET", `/magritte-coordinator/api/artifacts-drivers/drivers/${source}`)).json()).driverMavenCoordinates;

	expect((await upload(outsider, "evil:driver:1")).status).toBe(403);
	expect(await list(owner)).toEqual([]);
	expect((await upload(owner, "good:driver:1")).status).toBe(204);
	expect(await list(owner)).toEqual(["good:driver:1"]);
	const removal = await call(outsider, "DELETE", `/magritte-coordinator/api/artifacts-drivers/drivers/${source}`, { driverMavenCoordinates: ["good:driver:1"] });
	expect(removal.status).toBe(403);
	expect(await list(owner)).toEqual(["good:driver:1"]);
	expect((await call(owner, "DELETE", `/magritte-coordinator/api/artifacts-drivers/drivers/${source}`, { driverMavenCoordinates: ["good:driver:1"] })).status).toBe(204);
});

test("a viewer of a repository cannot publish or delete packages in it", async () => {
	const { state } = await import("../lib/compass-state");
	const { resources } = await import("../lib/store");
	const viewer = as(await createUser({ username: `sec04-viewer-${suffix}` }));
	const project = `ri.compass.main.folder.sec04-${suffix}`;
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `sec04-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	const created = await call(owner, "PUT", "/artifacts/api/repositories", { name: `repo-${suffix}`, parentCompassRid: project });
	expect(created.status).toBe(200);
	const { artifactsRepositoryRid: rid } = await created.json();
	const path = `/artifacts/api/repositories/${rid}/contents/release/conda/noarch/pkg-1.0-0.tar.bz2`;
	const send = (user: CurrentUser, method: string, token: string, payload?: string) =>
		userContext.run(user, async () => {
			const url = new URL(`http://localhost${path}`);
			const req = new Request(url, { method, headers: { "x-artifacts-token": token }, body: payload });
			return (await dispatch(req, url, url.pathname)) as Response;
		});
	const ownerToken = (await (await call(owner, "GET", `/artifacts/api/repositories/${rid}/conda/token`)).json()).token;
	expect((await send(owner, "PUT", ownerToken, "genuine")).status).toBe(200);
	expect(await (await call(viewer, "GET", path)).text()).toBe("genuine");

	const tokenResponse = await call(viewer, "GET", `/artifacts/api/repositories/${rid}/conda/token`);
	expect(tokenResponse.status).toBe(403);
	const forged = (await import("../services/artifacts")).issueToken;
	const viewerToken = await userContext.run(viewer, () => forged(rid, "conda"));
	expect((await send(viewer, "POST", viewerToken, "malicious")).status).toBe(403);
	expect((await send(viewer, "DELETE", viewerToken)).status).toBe(403);
	expect(await (await call(owner, "GET", path)).text()).toBe("genuine");
});

test("another user cannot queue or inspect peering of an artifact they cannot read", async () => {
	const relationshipRid = `relationship-${suffix}`;
	const id = `ri.quiver.main.artifact.peer-${suffix}`;
	const peer = "/ai-fde/api/artifact-peer";
	expect((await call(fallback, "PUT", "/ai-fde/api/artifact-peer-config/set-artifact-peering-config", { relationshipRid, producers: [], config: { isArp: true } })).status).toBe(200);
	expect((await call(owner, "POST", "/quiver/api/artifact/store_many", { artifacts: [{ id, type: "dashboard", name: "Peer board" }] })).status).toBe(204);
	const request = { relationshipRids: [relationshipRid], artifactIds: [id] };
	expect((await call(outsider, "PUT", `${peer}/export-immediately`, request)).status).toBe(404);
	expect((await call(owner, "PUT", `${peer}/export-immediately`, request)).status).toBe(204);
	expect(await (await call(outsider, "PUT", `${peer}/get-statuses`, request)).json()).toEqual({ statuses: {} });
	expect(await (await call(outsider, "PUT", `${peer}/get-clock-comparisons`, request)).json()).toEqual({ comparisons: {} });
	expect(await (await call(outsider, "PUT", `${peer}/filter-peerable-artifact-ids-v2`, request)).json()).toEqual([]);
	expect(Object.keys((await (await call(owner, "PUT", `${peer}/get-statuses`, request)).json()).statuses)).toEqual([id]);
});

test("only an admin can change the artifact replatforming peering flag", async () => {
	const input = { localRelationshipRid: `rel-${suffix}`, gothamNamespaceRid: "ns", isArp: true };
	const base = "/ai-fde/api/artifact-replatforming-peering-management";
	expect((await call(outsider, "PUT", `${base}/update-is-arp-config`, input)).status).toBe(403);
	expect(await (await call(outsider, "POST", `${base}/get-is-arp-config`, input)).json()).toEqual({ localIsArp: false, remoteIsArp: false });
	expect((await call(fallback, "PUT", `${base}/update-is-arp-config`, input)).status).toBe(200);
	expect(await (await call(outsider, "POST", `${base}/get-is-arp-config`, input)).json()).toEqual({ localIsArp: true, remoteIsArp: false });
});

test("package names of a private repository stay hidden even without a json content type", async () => {
	const { state } = await import("../lib/compass-state");
	const { resources } = await import("../lib/store");
	const project = `ri.compass.main.folder.sec04n-${suffix}`;
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `sec04n-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: owner.id } }];
	const { artifactsRepositoryRid: rid } = await (await call(owner, "PUT", "/artifacts/api/repositories", { name: `private-${suffix}`, parentCompassRid: project })).json();
	const token = (await (await call(owner, "GET", `/artifacts/api/repositories/${rid}/conda/token`)).json()).token;
	const publish = await userContext.run(owner, async () => {
		const url = new URL(`http://localhost/artifacts/api/repositories/${rid}/contents/release/conda/noarch/hidden-1.0-0.tar.bz2`);
		return (await dispatch(new Request(url, { method: "PUT", headers: { "x-artifacts-token": token }, body: "x" }), url, url.pathname)) as Response;
	});
	expect(publish.status).toBe(200);
	const search = (user: CurrentUser, path: string, payload: object) =>
		userContext.run(user, async () => {
			const url = new URL(`http://localhost${path}`);
			const req = new Request(url, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify(payload) });
			return (await dispatch(req, url, url.pathname)) as Response;
		});
	const names = { repositoryRid: rid, searchType: "CONDA", name: "" };
	expect((await search(owner, "/foundry-search/api/artifacts/v0/search-names", names)).status).toBe(200);
	expect((await search(outsider, "/foundry-search/api/artifacts/v0/search-names", names)).status).toBe(403);
	expect((await search(outsider, "/foundry-search/api/artifacts/v0/search", { repositoryRid: rid, searchType: "conda" })).status).toBe(403);
	expect((await search(outsider, "/foundry-search/api/artifacts/v0/artifact/versions", { repositoryRid: rid, searchType: "conda", name: "hidden" })).status).toBe(403);
});

test("download statistics cannot be attributed to another user with a forged token", async () => {
	const { downloadCounts } = await import("../services/artifacts");
	const { artifactsRepositoryRid: rid } = await (await call(owner, "PUT", "/artifacts/api/repositories", { name: `stats-${suffix}`, parentCompassRid: "ri.compass.main.folder.home" })).json();
	const path = "noarch/stats-1.0-0.tar.bz2";
	const token = (await (await call(owner, "GET", `/artifacts/api/repositories/${rid}/conda/token`)).json()).token;
	const content = `/artifacts/api/repositories/${rid}/contents/release/conda/${path}`;
	await userContext.run(owner, async () => {
		const url = new URL(`http://localhost${content}`);
		return dispatch(new Request(url, { method: "PUT", headers: { "x-artifacts-token": token }, body: "x" }), url, url.pathname);
	});
	const forged = `${Buffer.from(JSON.stringify({ u: owner.id })).toString("base64url")}.invalid`;
	expect((await call(outsider, "GET", `${content}?token=${forged}`)).status).toBe(200);
	const day = Math.floor(Date.now() / 864e5);
	const consumers = downloadCounts(rid, "conda", path, day, day).downloadsByConsumer.map((entry) => entry.consumer.rid);
	expect(consumers).toEqual([`ri.multipass..user.${outsider.id}`]);
});

test("another user's access to an artifact is not disclosed to a caller who cannot read it", async () => {
	const base = "/quiver/api/artifact";
	const id = `ri.quiver.main.artifact.access-${suffix}`;
	expect((await call(owner, "POST", `${base}/store_many`, { artifacts: [{ id, type: "dashboard", name: "Access board" }] })).status).toBe(204);
	const probe = await call(outsider, "PUT", `${base}/check-users-access-v2/${id}`, { userIds: [owner.id] });
	expect(probe.status).toBe(404);
	const allowed = await (await call(owner, "PUT", `${base}/check-users-access-v2/${id}`, { userIds: [owner.id] })).json();
	expect(allowed[owner.id]).toEqual({ mandatory: "HAS_ACCESS", discretionary: "HAS_ACCESS" });
});

test("a viewer cannot create a repository in a project by hiding the body from the gate", async () => {
	const { state } = await import("../lib/compass-state");
	const { resources } = await import("../lib/store");
	const project = `ri.compass.main.folder.sec04c-${suffix}`;
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `sec04c-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: outsider.id } },
	];
	const create = (user: CurrentUser, contentType: string) =>
		userContext.run(user, async () => {
			const url = new URL("http://localhost/artifacts/api/repositories");
			const req = new Request(url, { method: "PUT", headers: { "content-type": contentType }, body: JSON.stringify({ name: `planted-${contentType.length}`, parentCompassRid: project }) });
			return (await dispatch(req, url, url.pathname)) as Response;
		});
	expect((await create(outsider, "application/json")).status).toBe(403);
	expect((await create(outsider, "text/plain")).status).toBe(403);
	expect((await create(owner, "text/plain")).status).toBe(200);
});

test("a viewer cannot delete a repository, change its backing or clear deleted repositories", async () => {
	const { state } = await import("../lib/compass-state");
	const { resources } = await import("../lib/store");
	const project = `ri.compass.main.folder.sec04d-${suffix}`;
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `sec04d-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: outsider.id } },
	];
	const { artifactsRepositoryRid: rid } = await (await call(owner, "PUT", "/artifacts/api/repositories", { name: `backing-${suffix}`, parentCompassRid: project })).json();
	expect((await call(outsider, "POST", `/artifacts/api/repositories/${rid}/updateBacking`, { backingRepositories: [{ rid: "ri.artifacts.main.repository.evil" }] })).status).toBe(403);
	expect(await (await call(owner, "GET", `/artifacts/api/repositories/${rid}/backingRepositoriesWithTransitives`)).json()).toEqual([]);
	expect((await call(outsider, "DELETE", `/artifacts/api/repositories/${rid}`)).status).toBe(403);
	expect((await call(outsider, "POST", "/artifacts/api/admin/clearDeletedRepositories")).status).toBe(403);
	expect((await call(owner, "GET", `/artifacts/api/repositories/${rid}`)).status).toBe(200);
});
