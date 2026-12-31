import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { login, startServer } from "./auth-server";

const scratch = mkdtempSync(join(tmpdir(), "fossantir-gotham-"));
let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		redirect: "manual",
		headers: { cookie, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) },
	});

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "gotham-test-pass",
		FOSSANTIR_GOTHAM_STATE: scratch,
	});
	cookie = (await login(server.origin, "admin", "gotham-test-pass")).cookie;
}, 180_000);

afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

test("serves each app at its workspace path only when athena is on", async () => {
	const product = (name: string) => call("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: name }) });
	await product("gotham");
	for (const path of ["gaiaHomeApp", "graph", "objectExplorer", "dossier", "targetWorkbench", "operation", "fmv-player", "gotham-settings"]) {
		const response = await call(`/workspace/${path}`);
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("/gotham/assets/app.js");
	}
	for (const path of ["/gotham", "/gotham/gaia"]) {
		const old = await call(path);
		expect(old.headers.get("location")).toBeNull();
		expect(await old.text()).not.toContain("/gotham/assets/app.js");
	}
	const landing = await call("/workspace/home");
	expect(landing.headers.get("location")).toEndWith("/workspace/gaiaHomeApp");
	const shell = await (await call("/workspace/compass/home?foundry=1")).text();
	expect(shell).toContain("&quot;targetWorkbench&quot;:&quot;/workspace/targetWorkbench&quot;");
	const metadata = await (await call("/workspace/api/ams/metadataV2")).json();
	expect(metadata.applicationMetadata.find((app: { id: { appId: string } }) => app.id.appId === "gotham-dossier")?.route).toEndWith("/workspace/dossier");
	await product("foundry");
	expect(await (await call("/workspace/targetWorkbench/")).text()).not.toContain("/gotham/assets/app.js");
	expect(await (await call("/workspace/compass/home")).text()).not.toContain("targetWorkbench");
	await product("gotham");
});

test("builds the frontend bundle with blueprint css", async () => {
	const js = await call("/gotham/assets/app.js");
	expect(js.status).toBe(200);
	expect((await js.text()).length).toBeGreaterThan(100_000);
	const css = await call("/gotham/assets/app.css");
	const text = await css.text();
	expect(text).toContain(".bp6-dark");
	expect(text).toContain(".gx-bar-menus");
}, 60_000);

test("saves, updates and deletes maps", async () => {
	const created = await call("/gotham/api/v1/maps", {
		method: "POST",
		body: JSON.stringify({ title: "Harbor watch", view: { lon: 5, lat: 60, zoom: 6 } }),
	}).then((r) => r.json());
	expect(created.id).toBeString();
	const updated = await call(`/gotham/api/v1/maps/${created.id}`, {
		method: "PUT",
		body: JSON.stringify({ title: "Harbor watch 2" }),
	}).then((r) => r.json());
	expect(updated.title).toBe("Harbor watch 2");
	expect(updated.view.zoom).toBe(6);
	expect(updated.createdAt).toBe(created.createdAt);
	const list = await call("/gotham/api/v1/maps").then((r) => r.json());
	expect(list.data.map((m: { id: string }) => m.id)).toContain(created.id);
	expect((await call(`/gotham/api/v1/maps/${created.id}`, { method: "DELETE" })).status).toBe(204);
	expect((await call(`/gotham/api/v1/maps/${created.id}`)).status).toBe(404);
});

test("rejects unknown state kinds", async () => {
	expect((await call("/gotham/api/v1/secrets")).status).toBe(404);
});

test("graph and dossier data comes from the ontology api", async () => {
	const links = await call("/api/v2/ontologies/fossantir/objects/inv_people/P1/links/events").then((r) => r.json());
	expect(links.data.length).toBeGreaterThan(0);
});

test("saves workbench boards", async () => {
	const created = await call("/gotham/api/v1/boards", {
		method: "POST",
		body: JSON.stringify({ name: "Test board", cards: [{ id: "4321", stage: "intake" }] }),
	}).then((r) => r.json());
	const fetched = await call(`/gotham/api/v1/boards/${created.id}`).then((r) => r.json());
	expect(fetched.cards[0].stage).toBe("intake");
	expect((await call(`/gotham/api/v1/boards/${created.id}`, { method: "DELETE" })).status).toBe(204);
});

test("stores app settings and hides turned off apps from the portal", async () => {
	const initial = await (await call("/gotham/api/settings")).json();
	expect(initial.admin).toBe(true);
	expect(initial.defaults.gaiaBasemap).toBe("imagery");
	const saved = await call("/gotham/api/settings", {
		method: "PUT",
		body: JSON.stringify({ gotham: { apps: { video: { enabled: false } } }, defaults: { gaiaMode: "globe", workbenchStages: ["A", " B ", ""] } }),
	});
	expect(saved.status).toBe(200);
	const body = await saved.json();
	expect(body.gotham.apps.video.enabled).toBe(false);
	expect(body.maven.apps.graph.enabled).toBe(false);
	expect(body.maven.apps.gaia.enabled).toBe(true);
	expect(body.defaults).toEqual({ gaiaBasemap: "imagery", gaiaMode: "globe", workbenchStages: ["A", "B"] });
	await call("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: "gotham" }) });
	const after = await (await call("/gotham/api/settings")).json();
	expect(after.apps.video.enabled).toBe(false);
	expect(after.apps.settings.enabled).toBe(true);
});

const asUser = (session: string) => (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		redirect: "manual",
		headers: { cookie: session, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) },
	});

let rita: { id: string; call: ReturnType<typeof asUser> };
let admin: { id: string };

test("searches the user directory and resolves people", async () => {
	const created = await call("/fossantir/api/admin/users", {
		method: "POST",
		body: JSON.stringify({ username: "rita", displayName: "Rita Okafor", email: "rita@example.com", password: "rita password 1" }),
	}).then((r) => r.json());
	rita = { id: created.id, call: asUser((await login(server.origin, "rita", "rita password 1")).cookie) };
	admin = await call("/gotham/api/users/me").then((r) => r.json());
	expect(admin.id).toBeString();
	const me = await rita.call("/gotham/api/users/me").then((r) => r.json());
	expect(me).toMatchObject({ id: created.id, username: "rita", displayName: "Rita Okafor", initials: "RO", isAdmin: false });
	for (const q of ["rit", "okaf", "rita@ex"]) {
		const found = await call(`/gotham/api/users?q=${q}`).then((r) => r.json());
		expect(found.data.map((u: { id: string }) => u.id)).toEqual([created.id]);
	}
	const limited = await call("/gotham/api/users?limit=1").then((r) => r.json());
	expect(limited.data.length).toBe(1);
	const resolved = await call("/gotham/api/users/resolve", { method: "POST", body: JSON.stringify({ keys: ["rita", created.id, "nobody"] }) }).then((r) => r.json());
	expect(resolved.data.rita.id).toBe(created.id);
	expect(resolved.data[created.id].displayName).toBe("Rita Okafor");
	expect(resolved.data.nobody).toBeUndefined();
});

test("lists groups with their members", async () => {
	const group = await call("/fossantir/api/admin/groups", { method: "POST", body: JSON.stringify({ name: "Field team" }) }).then((r) => r.json());
	await call(`/fossantir/api/admin/groups/${group.id}`, { method: "PUT", body: JSON.stringify({ members: [rita.id] }) });
	const found = await rita.call("/gotham/api/groups?q=field").then((r) => r.json());
	expect(found.data).toHaveLength(1);
	expect(found.data[0].members.map((m: { username: string }) => m.username)).toEqual(["rita"]);
});

test("refuses anonymous calls to every gotham api", async () => {
	for (const path of ["/gotham/api/users", "/gotham/api/users/me", "/gotham/api/groups", "/gotham/api/v1/maps", "/gotham/api/settings", "/gotham/api/users/me/prefs"]) {
		const response = await fetch(`${server.origin}${path}`, { redirect: "manual" });
		expect(response.status).toBe(401);
	}
});

test("stamps creators and editors from the session", async () => {
	const created = await call("/gotham/api/v1/graphs", {
		method: "POST",
		body: JSON.stringify({ title: "Stamped", createdBy: "someone-else", owner: "someone-else" }),
	}).then((r) => r.json());
	expect(created.createdBy).toBe(admin.id);
	expect(created.owner).toBe(admin.id);
	const updated = await rita.call(`/gotham/api/v1/graphs/${created.id}`, { method: "PUT", body: JSON.stringify({ title: "Edited", owner: rita.id, updatedBy: admin.id }) }).then((r) => r.json());
	expect(updated.updatedBy).toBe(rita.id);
	expect(updated.createdBy).toBe(admin.id);
	expect(updated.owner).toBe(admin.id);
	expect((await call(`/gotham/api/v1/graphs/${created.id}`, { method: "DELETE" })).status).toBe(204);
});

test("message authors come from the session and only authors edit them", async () => {
	const channel = await call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "Ops", kind: "channel", private: false }) }).then((r) => r.json());
	const message = await rita.call("/gotham/api/v1/messages", {
		method: "POST",
		body: JSON.stringify({ channel: channel.id, author: admin.id, text: "hi @Admin", mentions: [{ type: "user", pk: admin.id, title: "Admin" }] }),
	}).then((r) => r.json());
	expect(message.author).toBe(rita.id);
	expect((await call(`/gotham/api/v1/messages/${message.id}`, { method: "PUT", body: JSON.stringify({ text: "changed" }) })).status).toBe(403);
	expect((await rita.call(`/gotham/api/v1/messages/${message.id}`, { method: "PUT", body: JSON.stringify({ author: admin.id }) }).then((r) => r.json())).author).toBe(rita.id);
	const other = await call("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "from admin" }) }).then((r) => r.json());
	expect((await rita.call(`/gotham/api/v1/messages/${other.id}`, { method: "DELETE" })).status).toBe(403);
});

test("direct messages and private channels stay with their members", async () => {
	const dm = await call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "Rita", kind: "dm", private: true, members: [rita.id] }) }).then((r) => r.json());
	expect(dm.members).toEqual([admin.id, rita.id]);
	const secret = await call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "Secret", kind: "channel", private: true, members: [admin.id] }) }).then((r) => r.json());
	await call("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: secret.id, text: "classified" }) });
	const ritaChannels = (await rita.call("/gotham/api/v1/channels").then((r) => r.json())).data.map((c: { id: string }) => c.id);
	expect(ritaChannels).toContain(dm.id);
	expect(ritaChannels).not.toContain(secret.id);
	const ritaMessages = (await rita.call("/gotham/api/v1/messages").then((r) => r.json())).data;
	expect(ritaMessages.some((m: { channel: string }) => m.channel === secret.id)).toBe(false);
	expect((await rita.call(`/gotham/api/v1/channels/${secret.id}`)).status).toBe(404);
	expect((await rita.call("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: secret.id, text: "let me in" }) })).status).toBe(403);
});

test("inbox state, stars and favorites are per user", async () => {
	await call("/gotham/api/v1/notifications", { method: "POST", body: JSON.stringify({ key: "maps:1", read: true }) });
	expect((await rita.call("/gotham/api/v1/notifications").then((r) => r.json())).data).toEqual([]);
	const saved = await call("/gotham/api/users/me/prefs", { method: "PUT", body: JSON.stringify({ stars: ["/gotham/graph"], favorites: ["inv_people"], other: 1 }) }).then((r) => r.json());
	expect(saved).toEqual({ stars: ["/gotham/graph"], favorites: ["inv_people"], muted: [], seen: {} });
	expect((await rita.call("/gotham/api/users/me/prefs").then((r) => r.json())).stars).toEqual([]);
});

test("stamps log entries in rooms and boards with their author", async () => {
	const room = await call("/gotham/api/v1/rooms", { method: "POST", body: JSON.stringify({ title: "Storm", log: [{ id: "a", text: "opened", author: rita.id }] }) }).then((r) => r.json());
	expect(room.log[0].author).toBe(admin.id);
	const next = await rita.call(`/gotham/api/v1/rooms/${room.id}`, { method: "PUT", body: JSON.stringify({ log: [{ id: "a", text: "opened", author: rita.id }, { id: "b", text: "update", author: admin.id }] }) }).then((r) => r.json());
	expect(next.log.map((l: { author: string }) => l.author)).toEqual([admin.id, rita.id]);
	const board = await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: "B", cards: [{ id: "1", assignee: rita.id, log: [{ text: "Created" }] }] }) }).then((r) => r.json());
	const moved = await rita.call(`/gotham/api/v1/boards/${board.id}`, { method: "PUT", body: JSON.stringify({ cards: [{ id: "1", assignee: rita.id, log: [{ text: "Created" }, { text: "Moved" }] }] }) }).then((r) => r.json());
	expect(moved.cards[0].log.map((l: { by: string }) => l.by)).toEqual([admin.id, rita.id]);
	expect(moved.cards[0].assignee).toBe(rita.id);
});

test("reports who is present in a room", async () => {
	await rita.call("/gotham/api/presence", { method: "POST", body: JSON.stringify({ room: "chat" }) });
	const seen = await call("/gotham/api/presence", { method: "POST", body: JSON.stringify({ room: "chat" }) }).then((r) => r.json());
	expect(seen.data.map((p: { id: string }) => p.id).sort()).toEqual([admin.id, rita.id].sort());
});
