import { expect, test } from "bun:test";
import { SQL } from "bun";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InboxWatch, watchChanges } from "../../web/gotham/inbox-watch";
import { login, startServer } from "./auth-server";

test("computes changed properties without conflating absent and empty values", () => {
	expect(watchChanges({ key: "change", title: "Object", at: "", before: { keep: "same", empty: "", removed: "old" }, after: { keep: "same", added: "new" } })).toEqual([
		{ key: "empty", before: "", after: undefined }, { key: "removed", before: "old", after: undefined }, { key: "added", before: undefined, after: "new" },
	]);
	expect(watchChanges({ key: "create", title: "Object", at: "", before: null, after: { city: "Harbor" } })).toEqual([{ key: "city", before: undefined, after: "Harbor" }]);
});

test("renders creation and deletion snapshots without confusing empty values with missing values", () => {
	const base = { key: "event", title: "Harbor <script>", at: "2026-01-01T00:00:00Z", object: { type: "airports", pk: "port/one" } };
	const created = renderToStaticMarkup(createElement(InboxWatch, { event: { ...base, transition: "create", before: null, after: { city: "", name: "New harbor" } }, events: [] }));
	expect(created).toContain("(empty)");
	expect(created).toContain("New harbor");
	expect(created).toContain("Harbor &lt;script&gt;");
	expect(created).not.toContain("Harbor <script>");
	expect(created).toContain("object=airports%2Fport%2Fone");
	const deleted = renderToStaticMarkup(createElement(InboxWatch, { event: { ...base, transition: "delete", before: { name: "Old harbor" }, after: null }, events: [] }));
	expect(deleted).toContain("Old harbor");
	expect(deleted).toContain("This object was deleted");
	expect(deleted).not.toContain(">Open object</a>");
});

test("renders immutable watch changes, archived history, real links and deleted objects", async () => {
	const server = await startServer(`fossantir_inbox_watch_${Date.now()}`, { FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_ADMIN_USERNAME: "admin", FOSSANTIR_ADMIN_PASSWORD: "watch-renderer-test-pass" });
	const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
	const browser = await chromium.launch();
	try {
		const { cookie } = await login(server.origin, "admin", "watch-renderer-test-pass");
		const call = async (path: string, method = "GET", body?: unknown) => {
			const response = await fetch(`${server.origin}${path}`, { method, headers: { cookie, origin: server.origin, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
			expect(response.ok).toBe(true);
			return response.json();
		};
		const action = (kind: string, parameters: unknown) => call(`/api/v2/ontologies/fossantir/actions/${kind}-airports/apply`, "POST", { parameters });
		const initial = await call("/api/v2/ontologies/fossantir/objects/airports/LHR");
		await call("/gotham/api/v1/subscriptions", "POST", { alertType: "object", title: "Airport operations watch", objectType: "airports", primaryKey: "LHR" });
		await action("modify", { objectRid: "LHR", city: "Harbor east" });
		const waitEvents = async (count: number) => {
			for (let i = 0; i < 100; i++) {
				const { data } = await call("/gotham/api/v1/inboxmessages");
				if (data.length === count) return data;
				await Bun.sleep(50);
			}
			throw new Error(`Expected ${count} stored events`);
		};
		const [first] = await waitEvents(1);
		await call("/gotham/api/v1/notifications", "POST", { key: first.key, read: true, archived: true });
		await action("modify", { objectRid: "LHR", city: "Harbor west" });
		await waitEvents(2);
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/inboxApp`);
		await page.locator(".gx-ib-item").filter({ hasText: "Airport operations watch" }).click();
		const changes = page.getByRole("table", { name: "Property changes" });
		await changes.waitFor();
		expect(await changes.innerText()).toContain("Harbor east");
		expect(await changes.innerText()).toContain("Harbor west");
		expect(await page.getByRole("region", { name: "Object watch alert" }).innerText()).toContain("LHR");
		if (process.env.INBOX_WATCH_SCREENSHOT) await page.screenshot({ path: process.env.INBOX_WATCH_SCREENSHOT });
		if (process.env.INBOX_WATCH_CSS && process.env.INBOX_WATCH_STYLED_SCREENSHOT) {
			await page.addStyleTag({ content: await Bun.file(process.env.INBOX_WATCH_CSS).text() });
			await page.screenshot({ path: process.env.INBOX_WATCH_STYLED_SCREENSHOT });
		}
		await page.getByRole("tab", { name: "History (2)", exact: true }).click();
		expect(await page.locator(".gx-ib-watch-history article").count()).toBe(2);
		expect(await page.locator(".gx-ib-watch-history").innerText()).toContain(initial.city);
		let failLinks = true;
		await page.route("**/outgoingLinkTypes", (route) => failLinks ? route.fulfill({ status: 503, json: {} }) : route.continue());
		await page.getByRole("tab", { name: "Linked objects", exact: true }).click();
		await page.getByText("Linked objects unavailable", { exact: true }).waitFor();
		failLinks = false;
		await page.getByRole("button", { name: "Try again", exact: true }).click();
		await page.locator(".gx-ib-watch-links").waitFor();
		const actualLinks = await call("/api/v2/ontologies/fossantir/objects/airports/LHR/links/tracked_assets?pageSize=200");
		expect(actualLinks.data.length).toBeGreaterThan(0);
		for (const obj of actualLinks.data) expect(await page.locator(".gx-ib-watch-links").innerText()).toContain(obj.__title ?? obj.name ?? obj.__primaryKey);
		await action("delete", { objectRid: "LHR" });
		const events = await waitEvents(3);
		expect(events.find((e: { key: string }) => e.key === first.key).after.city).toBe("Harbor east");
		await page.reload();
		await page.locator(".gx-ib-item").filter({ hasText: "Airport operations watch" }).first().click();
		await page.getByRole("region", { name: "Object watch alert" }).waitFor();
		expect(await page.locator(".gx-ib-watch-object").innerText()).toContain("This object was deleted");
		expect(await page.getByRole("button", { name: "Object deleted", exact: true }).isDisabled()).toBe(true);
		expect(await page.getByRole("table", { name: "Property changes" }).innerText()).toContain("Harbor west");
		await page.getByRole("tab", { name: "Linked objects", exact: true }).click();
		expect(await page.getByRole("tabpanel").innerText()).toContain("Current linked objects are unavailable");
		await page.locator(".gx-ib-item").filter({ hasText: "Airport operations watch" }).nth(1).click();
		expect(await page.getByRole("table", { name: "Property changes" }).innerText()).toContain("Harbor east");
		await page.getByRole("tab", { name: "Linked objects", exact: true }).click();
		await page.getByText("This object is no longer available. Current linked objects are unavailable.", { exact: true }).waitFor();
		await page.getByRole("tab", { name: "Properties", exact: true }).click();
		expect(await page.getByRole("table", { name: "Property changes" }).innerText()).toContain("Harbor west");
	} finally {
		await browser.close();
		await server.stop();
		const admin = new SQL(process.env.FOSSANTIR_PG ?? "postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test");
		await admin.unsafe(`drop database "${new URL(server.pg).pathname.slice(1)}" with (force)`);
		await admin.close();
	}
}, 240_000);
