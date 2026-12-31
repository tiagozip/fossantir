import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
let db: SQL;

const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		redirect: "manual",
		headers: { cookie, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) },
	});

beforeAll(async () => {
	server = await startServer("fossantir_test_demo_purge", {
		FOSSANTIR_DEMO_DATA: "1",
		FOSSANTIR_DEMO_SEED: "1",
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "demo-purge-pass",
	});
	cookie = (await login(server.origin, "admin", "demo-purge-pass")).cookie;
	db = new SQL(server.pg, { max: 1 });
}, 180_000);

afterAll(async () => {
	await db?.close();
	await server?.stop();
});

const resourceRids = async () => new Set(((await db`select rid from resources`) as { rid: string }[]).map((r) => r.rid));

test("purge removes demo content and keeps user content", async () => {
	const userFolder = await call("/compass/api/folders", {
		method: "POST",
		body: JSON.stringify({ parentId: "ri.compass.main.folder.proj-demo", name: "My own folder" }),
	}).then((r) => r.json());
	expect(userFolder.rid).toBeString();
	const seededChannel = await call("/gotham/api/v1/channels", {
		method: "POST",
		body: JSON.stringify({ name: "General", topic: "Announcements and everyday discussion", private: false, kind: "channel" }),
	}).then((r) => r.json());
	const usedChannel = await call("/gotham/api/v1/channels", {
		method: "POST",
		body: JSON.stringify({ name: "Facilities", topic: "Office moves, rooms and equipment", private: false, kind: "channel" }),
	}).then((r) => r.json());
	const ownChannel = await call("/gotham/api/v1/channels", {
		method: "POST",
		body: JSON.stringify({ name: "Night shift", topic: "", private: false, kind: "channel" }),
	}).then((r) => r.json());
	const message = await call("/gotham/api/v1/messages", {
		method: "POST",
		body: JSON.stringify({ channel: usedChannel.id, text: "moving desks on friday" }),
	});
	expect(message.ok).toBe(true);

	const before = await resourceRids();
	expect(before.has("ri.foundry.main.dataset.flights")).toBe(true);
	expect(before.has("ri.foundry.main.dataset.tracked_assets")).toBe(true);
	expect(before.has("ri.compass.main.folder.airline-ops")).toBe(true);

	const dry = await call("/fossantir/api/seed/purge-demo").then((r) => r.json());
	expect(dry.dryRun).toBe(true);
	expect(dry.removed.datasets).toBeGreaterThan(10);
	expect(dry.removed["gotham items"]).toBe(1);
	expect((await resourceRids()).has("ri.foundry.main.dataset.flights")).toBe(true);

	const purged = await call("/fossantir/api/seed/purge-demo", { method: "POST" }).then((r) => r.json());
	expect(purged.removed).toEqual(dry.removed);
	await Bun.sleep(1500);

	const after = await resourceRids();
	for (const rid of [
		"ri.foundry.main.dataset.flights",
		"ri.foundry.main.dataset.airports",
		"ri.foundry.main.dataset.tracked_assets",
		"ri.foundry.main.dataset.inv_people",
		"ri.compass.main.folder.samples",
		"ri.compass.main.folder.airline-ops",
		"ri.aip-agents.main.skill.flights-ops-briefing",
		"ri.stemma.main.repository.demo-transforms",
	])
		expect(after.has(rid)).toBe(false);
	expect(after.has(userFolder.rid)).toBe(true);
	expect(after.has("ri.compass.main.folder.proj-demo")).toBe(true);
	expect(after.has("ri.compass.main.folder.home")).toBe(true);
	expect(((await db`select count(*)::int as n from files where dataset_rid = 'ri.foundry.main.dataset.flights'`) as { n: number }[])[0].n).toBe(0);

	const channels = ((await db`select id from gotham_items where kind = 'channels'`) as { id: string }[]).map((c) => c.id);
	expect(channels).not.toContain(seededChannel.id);
	expect(channels).toContain(usedChannel.id);
	expect(channels).toContain(ownChannel.id);
	expect(((await db`select count(*)::int as n from gotham_items where kind = 'messages'`) as { n: number }[])[0].n).toBe(1);
	expect(((await db`select count(*)::int as n from users`) as { n: number }[])[0].n).toBeGreaterThan(0);

	const again = await call("/fossantir/api/seed/purge-demo", { method: "POST" }).then((r) => r.json());
	expect(again.removed).toEqual({});
	expect((await call("/compass/api/folders/home/v2")).ok).toBe(true);
}, 120_000);
