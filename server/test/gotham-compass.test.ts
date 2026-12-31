import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { login, startServer } from "./auth-server";

const scratch = mkdtempSync(join(tmpdir(), "fossantir-gotham-compass-"));
let server: Awaited<ReturnType<typeof startServer>>;
let admin = "";
let viewer = "";
let outsider = "";
let viewerId = "";

const as = (cookie: string) => (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		redirect: "manual",
		headers: { cookie, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) },
	});

const addUser = async (username: string) => {
	const created = await as(admin)("/fossantir/api/admin/users", {
		method: "POST",
		body: JSON.stringify({ username, displayName: username, email: `${username}@example.com`, password: `${username} password 1` }),
	}).then((r) => r.json());
	return { id: created.id as string, cookie: (await login(server.origin, username, `${username} password 1`)).cookie };
};

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_compass", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "gotham-compass-pass",
		FOSSANTIR_GOTHAM_STATE: scratch,
	});
	admin = (await login(server.origin, "admin", "gotham-compass-pass")).cookie;
	const v = await addUser("vera");
	viewer = v.cookie;
	viewerId = v.id;
	outsider = (await addUser("otto")).cookie;
}, 180_000);

afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

test("gotham maps are compass resources through their whole lifecycle", async () => {
	const call = as(admin);
	const map = await call("/gotham/api/v1/maps", { method: "POST", body: JSON.stringify({ title: "Harbor", view: { lat: 1, lon: 2, zoom: 3 } }) }).then((r) => r.json());
	expect(map.id).toMatch(/^ri\.gotham-artifact\.0-0\.gaia-map\./);
	expect(map.rid).toBe(map.id);
	expect(map.parentRid).toBe("ri.compass.main.folder.home");

	const children = await call("/compass/api/folders/ri.compass.main.folder.home/children").then((r) => r.json());
	const listed = children.values.find((v: { rid: string }) => v.rid === map.id);
	expect(listed).toMatchObject({ name: "Harbor", type: "gaia-map" });
	const found = await call("/compass/api/search", { method: "POST", body: JSON.stringify({ text: "harbor", filter: { type: "gaia-map" } }) }).then((r) => r.json());
	expect(found.map((f: { result: { rid: string } }) => f.result.rid)).toContain(map.id);
	const actions = await call("/compass/api/registry/actions").then((r) => r.json());
	expect(actions.find((a: { match: string; name: string }) => a.match === "gotham-artifact.*.gaia-map" && a.name === "default").url).toBe("/gaiaHomeApp?map={rid}");

	expect((await call(`/compass/api/resources/${map.id}/name`, { method: "POST", body: JSON.stringify({ name: "Harbor watch" }) })).status).toBe(200);
	expect((await call(`/gotham/api/v1/maps/${map.id}`).then((r) => r.json())).title).toBe("Harbor watch");
	const renamed = await call(`/gotham/api/v1/maps/${map.id}`, { method: "PUT", body: JSON.stringify({ title: "Harbor patrol" }) }).then((r) => r.json());
	expect(renamed.title).toBe("Harbor patrol");
	expect((await call(`/compass/api/resources/${map.id}`).then((r) => r.json())).name).toBe("Harbor patrol");

	const folder = await call("/compass/api/folders", { method: "POST", body: JSON.stringify({ parentId: "ri.compass.main.folder.home", name: `Ops ${crypto.randomUUID().slice(0, 6)}` }) }).then((r) => r.json());
	expect((await call("/compass/api/resources/move", { method: "POST", body: JSON.stringify({ destinationRid: folder.rid, resourceRids: [map.id] }) })).status).toBe(200);
	expect((await call(`/gotham/api/v1/maps/${map.id}`).then((r) => r.json())).parentRid).toBe(folder.rid);
	const stale = await call(`/gotham/api/v1/maps/${map.id}`, { method: "PUT", body: JSON.stringify({ parentRid: "ri.compass.main.folder.home" }) }).then((r) => r.json());
	expect(stale.parentRid).toBe(folder.rid);
	const back = await call(`/gotham/api/v1/maps/${map.id}`, { method: "PUT", body: JSON.stringify({ moveTo: "ri.compass.main.folder.home" }) }).then((r) => r.json());
	expect(back.parentRid).toBe("ri.compass.main.folder.home");

	expect((await call(`/gotham/api/v1/maps/${map.id}`, { method: "DELETE" })).status).toBe(204);
	expect((await call(`/gotham/api/v1/maps/${map.id}`)).status).toBe(404);
	expect((await call(`/compass/api/resources/${map.id}`).then((r) => r.json())).directlyTrashed).toBe(true);
	expect((await call("/gotham/api/v1/maps").then((r) => r.json())).data.map((m: { id: string }) => m.id)).not.toContain(map.id);
	expect((await call("/compass/api/batch/trash/restore", { method: "POST", body: JSON.stringify([map.id]) })).status).toBe(200);
	expect((await call(`/gotham/api/v1/maps/${map.id}`)).status).toBe(200);
});

test("role grants on a gotham artifact gate its reads and writes", async () => {
	const call = as(admin);
	const board = await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: "Shared board" }) }).then((r) => r.json());
	expect(board.name).toBe("Shared board");
	const grant = await call(`/compass/api/roles/v2/${board.id}`, {
		method: "POST",
		body: JSON.stringify({ grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:view", principal: { type: "USER", id: viewerId } } }] }),
	});
	expect(grant.status).toBe(200);

	expect((await as(viewer)(`/gotham/api/v1/boards/${board.id}`)).status).toBe(200);
	expect((await as(viewer)(`/gotham/api/v1/boards/${board.id}`, { method: "PUT", body: JSON.stringify({ name: "Taken" }) })).status).toBe(403);
	expect((await as(viewer)(`/gotham/api/v1/boards/${board.id}`, { method: "DELETE" })).status).toBe(403);

	expect((await as(outsider)(`/gotham/api/v1/boards/${board.id}`)).status).not.toBe(200);
	expect((await as(outsider)(`/gotham/api/v1/boards/${board.id}`, { method: "PUT", body: JSON.stringify({ name: "Taken" }) })).status).toBe(403);
	expect((await as(outsider)("/gotham/api/v1/boards").then((r) => r.json())).data.map((b: { id: string }) => b.id)).not.toContain(board.id);
	expect((await call(`/gotham/api/v1/boards/${board.id}`).then((r) => r.json())).name).toBe("Shared board");
});

test("search and listings only show resources the user can read", async () => {
	const call = as(admin);
	const tag = crypto.randomUUID().slice(0, 8);
	const board = await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: `Hidden board ${tag}` }) }).then((r) => r.json());
	const dataset = await call("/compass/api/resources", {
		method: "POST",
		body: JSON.stringify({ parentId: "ri.compass.main.folder.home", name: `Hidden dataset ${tag}`, rid: `ri.foundry.main.dataset.${crypto.randomUUID()}` }),
	}).then((r) => r.json());
	for (const rid of [board.id, dataset.rid]) {
		const granted = await call(`/compass/api/roles/v2/${rid}`, {
			method: "POST",
			body: JSON.stringify({ grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:view", principal: { type: "USER", id: viewerId } } }] }),
		});
		expect(granted.status).toBe(200);
	}
	const rids = [board.id, dataset.rid];
	const seen = async (cookie: string) => {
		const user = as(cookie);
		const search = await user("/compass/api/search", { method: "POST", body: JSON.stringify({ text: tag }) }).then((r) => r.json());
		const children = await user("/compass/api/folders/ri.compass.main.folder.home/children?limit=1000").then((r) => r.json());
		const all = await user("/compass/api/all-resources?pageSize=1000").then((r) => r.json());
		const monocle = await user("/foundry-search/api/compass/v0/search", { method: "POST", body: JSON.stringify({ text: tag }) }).then((r) => r.json());
		const text = JSON.stringify([search, children, all, monocle]);
		return rids.map((rid) => text.includes(rid));
	};
	expect(await seen(viewer)).toEqual([true, true]);
	expect(await seen(outsider)).toEqual([false, false]);
	expect((await as(outsider)(`/gotham/api/v1/boards/${board.id}`)).status).toBe(403);
});

test("chat stays out of compass", async () => {
	const channel = await as(admin)("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "Ops", kind: "channel" }) }).then((r) => r.json());
	expect(channel.id).not.toStartWith("ri.");
	expect((await as(admin)(`/compass/api/resources/${channel.id}`)).status).not.toBe(200);
});
