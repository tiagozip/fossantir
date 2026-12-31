import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { login, startServer } from "./auth-server";

const scratch = mkdtempSync(join(tmpdir(), "gotham-subscriptions-"));
let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
let other = "";
const call = (path: string, method = "GET", body?: unknown, session = cookie) => fetch(`${server.origin}${path}`, { method, headers: { cookie: session, origin: server.origin, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
const create = async (body: unknown) => {
	const r = await call("/gotham/api/v1/subscriptions", "POST", body);
	expect(r.status).toBe(200);
	return r.json();
};
const messages = async (session = cookie) => (await (await call("/gotham/api/v1/inboxmessages", "GET", undefined, session)).json()).data;
const action = async (name: string, parameters: unknown) => {
	const r = await call(`/api/v2/ontologies/fossantir/actions/${name}-airports/apply`, "POST", { parameters });
	expect(r.status).toBe(200);
	expect((await r.json()).validation.result).toBe("VALID");
};
const waitFor = async (count: number) => {
	for (let i = 0; i < 100; i++) {
		const rows = await messages();
		if (rows.length >= count) return rows;
		await Bun.sleep(50);
	}
	throw new Error(`expected ${count} messages, got ${JSON.stringify(await messages())}`);
};

beforeAll(async () => {
	server = await startServer(`fossantir_subscriptions_${Date.now()}`, { FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_ADMIN_USERNAME: "admin", FOSSANTIR_ADMIN_PASSWORD: "subscription-test-pass", FOSSANTIR_GOTHAM_STATE: scratch });
	cookie = (await login(server.origin, "admin", "subscription-test-pass")).cookie;
	const created = await call("/fossantir/api/admin/users", "POST", { username: "observer", displayName: "Observer", password: "observer-password-123" });
	expect(created.status).toBe(200);
	other = (await login(server.origin, "observer", "observer-password-123")).cookie;
}, 240_000);
afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

test("object watches persist stable private alerts and retain archived state after unsubscribe", async () => {
	await action("create", { code: "SUB1", city: "Harbor", lat: 20, lon: 20 });
	expect(await messages()).toEqual([]);
	const sub = await create({ alertType: "object", title: "Harbor watch", objectType: "airports", primaryKey: "SUB1", createdBy: "forged" });
	expect((await (await call("/gotham/api/v1/subscriptions", "GET", undefined, other)).json()).data).toEqual([]);
	for (const method of ["GET", "PUT", "DELETE"]) expect((await call(`/gotham/api/v1/subscriptions/${sub.id}`, method, method === "PUT" ? { enabled: false } : undefined, other)).status).toBe(404);
	await action("modify", { objectRid: "SUB1", city: "Harbor east" });
	const [hit] = await waitFor(1);
	expect(hit.key).toStartWith(`subscription:${sub.id}:`);
	expect(hit).toMatchObject({ subscriptionId: sub.id, alertType: "object", object: { type: "airports", pk: "SUB1" }, before: { city: "Harbor" }, after: { city: "Harbor east" } });
	expect(await messages(other)).toEqual([]);
	expect((await call(`/gotham/api/v1/inboxmessages/${hit.id}`, "GET", undefined, other)).status).toBe(404);
	expect((await call("/gotham/api/v1/inboxmessages", "POST", hit)).status).toBe(405);
	await call("/gotham/api/v1/notifications", "POST", { key: hit.key, read: true, starred: true, archived: true });
	await call(`/gotham/api/v1/subscriptions/${sub.id}`, "DELETE");
	await action("modify", { objectRid: "SUB1", city: "Harbor west" });
	await Bun.sleep(200);
	expect((await messages()).map((m: { key: string }) => m.key)).toEqual([hit.key]);
	expect((await (await call("/gotham/api/v1/notifications")).json()).data).toContainEqual(expect.objectContaining({ key: hit.key, read: true, starred: true, archived: true }));
});

test("search feeds notify only on entering results and fences emit actual enter/exit transitions", async () => {
	const search = await create({ alertType: "search", title: "New harbor results", objectType: "airports", query: "subscription harbor" });
	const fence = await create({ alertType: "geofence", title: "Port boundary", objectType: "airports", polygon: [[-1, -1], [1, -1], [1, 1], [-1, 1]], transition: "both" });
	await action("create", { code: "SUB2", city: "Outside", lat: 5, lon: 5 });
	await action("modify", { objectRid: "SUB2", city: "Subscription harbor", lat: 0, lon: 0 });
	const rows = await waitFor(3);
	expect(rows.find((m: { subscriptionId: string }) => m.subscriptionId === search.id)?.transition).toBe("match");
	expect(rows.find((m: { subscriptionId: string }) => m.subscriptionId === fence.id)?.transition).toBe("enter");
	await action("modify", { objectRid: "SUB2", city: "Subscription harbor north", lat: 0.5 });
	await action("modify", { objectRid: "SUB2", lat: 5 });
	const after = await waitFor(4);
	expect(after.filter((m: { subscriptionId: string }) => m.subscriptionId === search.id)).toHaveLength(1);
	expect(after.filter((m: { subscriptionId: string }) => m.subscriptionId === fence.id).map((m: { transition: string }) => m.transition).sort()).toEqual(["enter", "exit"]);
	expect(await messages(other)).toEqual([]);
});

test("rejects malformed subscriptions and prevents payload forgery", async () => {
	for (const body of [{ alertType: "unknown", title: "No" }, { alertType: "object", title: "No", objectType: "airports" }, { alertType: "search", title: "No", objectType: "airports", query: " " }, { alertType: "geofence", title: "No", polygon: [[0, 0], [1, 1], [2, 2]] }]) expect((await call("/gotham/api/v1/subscriptions", "POST", body)).status).toBe(400);
	const sub = await create({ alertType: "object", title: "Disabled", objectType: "airports", primaryKey: "SUB1", enabled: false, before: { forged: true } });
	expect(sub.before).toBeUndefined();
	await action("modify", { objectRid: "SUB1", city: "Final" });
	await Bun.sleep(200);
	expect((await messages()).filter((m: { subscriptionId: string }) => m.subscriptionId === sub.id)).toHaveLength(0);
});

test("Browser subscribes through the real API and Inbox renders the stored event", async () => {
	const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
	const browser = await chromium.launch();
	const page = await browser.newPage();
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await action("create", { code: "SUBUI", city: "UI Harbor", lat: 20, lon: 20 });
		const document = await (await call("/gotham/api/v1/documents", "POST", { title: "Subscription browser fixture", body: "Watched airport", source: "airports/SUBUI", annotations: [] })).json();
		await page.goto(`${server.origin}/workspace/browser?document=${encodeURIComponent(document.id)}`);
		const subscribe = page.getByRole("button", { name: "Subscribe to Watch: Subscription browser fixture", exact: true });
		await subscribe.waitFor({ timeout: 10000 }).catch(async (error) => { throw new Error(`${error}\n${await page.locator("body").innerText()}`); });
		await page.waitForFunction(() => !document.querySelector('button[aria-label="Subscribe to Watch: Subscription browser fixture"]')?.hasAttribute("disabled"));
		await subscribe.click({ timeout: 10000 }).catch(async (error) => { throw new Error(`${error}\n${await page.locator("body").innerText()}`); });
		await page.getByRole("button", { name: "Unsubscribe from Watch: Subscription browser fixture", exact: true }).waitFor();
		const subscriptions = (await (await call("/gotham/api/v1/subscriptions")).json()).data;
		const sub = subscriptions.find((s: { title: string }) => s.title === "Watch: Subscription browser fixture");
		expect(sub).toMatchObject({ objectType: "airports", primaryKey: "SUBUI", alertType: "object" });
		await action("modify", { objectRid: "SUBUI", city: "Browser verified city" });
		await waitFor(5);
		await page.goto(`${server.origin}/workspace/inboxApp`);
		await page.getByText("Object watch feeds", { exact: true }).waitFor();
		await page.locator(".gx-ib-item").filter({ hasText: "Watch: Subscription browser fixture" }).click();
		expect(await page.locator(".gx-ib-message").innerText()).toContain("city changed");
		const events = await messages();
		expect(events.find((m: { subscriptionId: string }) => m.subscriptionId === sub.id)?.after.city).toBe("Browser verified city");
		const feed = page.locator(".gx-ib-feed").filter({ hasText: "Watch: Subscription browser fixture" });
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mute feed", exact: true }).click();
		await page.waitForFunction(() => !Array.from(document.querySelectorAll(".gx-ib-item")).some((row) => row.textContent?.includes("Watch: Subscription browser fixture")));
		expect((await (await call("/gotham/api/users/me/prefs")).json()).muted).toContain("inbox:Watch: Subscription browser fixture");
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Unmute feed", exact: true }).click();
		await page.locator(".gx-ib-item").filter({ hasText: "Watch: Subscription browser fixture" }).waitFor();
		await feed.click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: "Move to channel" }).hover();
		await page.locator(".bp6-menu-item", { hasText: /^New channel\.\.\.$/ }).click();
		await page.getByLabel("Channel name").fill("Subscription triage");
		await page.getByRole("button", { name: "Create", exact: true }).click();
		const channel = page.locator(".gx-ib-group").filter({ has: page.locator(".gx-ib-group-head", { hasText: "Subscription triage" }) });
		await channel.locator(".gx-ib-feed").filter({ hasText: "Watch: Subscription browser fixture" }).waitFor();
		expect((await (await call("/gotham/api/users/me/prefs")).json()).feedChannels["Watch: Subscription browser fixture"]).toBe("Subscription triage");
		const polygon = [[30, 30], [31, 30], [31, 31], [30, 31]];
		const map = await (await call("/gotham/api/v1/maps", "POST", { title: "Subscription map", annotations: [{ id: "port", kind: "polygon", coords: polygon, label: "Port", color: "#FBB360" }] })).json();
		await page.goto(`${server.origin}/workspace/gaiaHomeApp?map=${encodeURIComponent(map.id)}`);
		await page.getByRole("button", { name: "Expand annotations", exact: true }).click();
		await page.getByRole("button", { name: "Subscribe to Geofence: Port", exact: true }).click();
		await page.getByRole("button", { name: "Unsubscribe from Geofence: Port", exact: true }).waitFor();
		const fences = (await (await call("/gotham/api/v1/subscriptions")).json()).data;
		expect(fences.find((s: { title: string }) => s.title === "Geofence: Port")).toMatchObject({ alertType: "geofence", polygon, transition: "both" });
		await page.getByRole("button", { name: "Unsubscribe from Geofence: Port", exact: true }).click();
		await page.getByRole("button", { name: "Subscribe to Geofence: Port", exact: true }).waitFor();
		expect((await (await call("/gotham/api/v1/subscriptions")).json()).data.some((s: { title: string }) => s.title === "Geofence: Port")).toBe(false);
	} finally {
		await browser.close();
	}
});
