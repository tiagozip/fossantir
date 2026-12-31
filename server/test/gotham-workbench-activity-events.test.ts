import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

const call = (path: string, init: RequestInit = {}) => fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json" } });
const read = (id: string) => call(`/gotham/api/v1/boards/${id}`).then((response) => response.json());
const until = async (run: () => Promise<unknown>, want: unknown) => {
	const end = Date.now() + 10_000;
	let got = await run();
	while (JSON.stringify(got) !== JSON.stringify(want) && Date.now() < end) {
		await Bun.sleep(100);
		got = await run();
	}
	expect(got).toEqual(want);
};

beforeAll(async () => {
	server = await startServer("fossantir_test_workbench_activity_events", { FOSSANTIR_ADMIN_USERNAME: "root", FOSSANTIR_ADMIN_PASSWORD: "root password 1", FOSSANTIR_PRODUCT: "gotham" });
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 240_000);

afterAll(async () => server?.stop());

const card = (id: string, title: string) => ({ id, type: "inv_events", pk: id, title, stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: "2026-12-01T09:00:00.000Z", log: [{ at: "2026-12-01T09:00:00.000Z", text: "Created" }] });

test("board mutations write grouped events with server-stamped authors and legacy mirrors, and reload renders them", async () => {
	const me = await call("/gotham/api/users/me").then((response) => response.json());
	const created = await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: "Community cases", cards: [card("a", "Library access"), card("b", "Park inspection")] }) }).then((response) => response.json());
	expect(created.cards[0].events).toBeUndefined();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1504, height: 840 } });
		await page.context().addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/targetWorkbench?board=${encodeURIComponent(created.id)}`, { waitUntil: "networkidle" });
		await page.locator(".gx-wb-card", { hasText: "Library access" }).dragTo(page.getByRole("group", { name: "Triage", exact: true }));
		await until(async () => (await read(created.id)).cards[0].stage, "triage");
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		await page.getByRole("button", { name: /Priority:\s*Priority 1/ }).click();
		await page.getByRole("menuitem", { name: "Priority 3", exact: true }).click();
		for (const name of ["Link a source object", "Add a summary", "Verify details", "Get approval"]) await page.getByRole("button", { name, exact: true }).click();
		await until(async () => (await read(created.id)).cards[0].stage, "progress");
		const after = await read(created.id);
		const first = after.cards[0];
		expect(first.events.map((event: { action: string }) => event.action)).toEqual(["move", "priority", "requirement", "requirement", "requirement", "requirement"]);
		expect(new Set(first.events.map((event: { id: string }) => event.id)).size).toBe(6);
		expect(first.events.every((event: { by: string; version: number }) => event.by === me.id && event.version === 1)).toBe(true);
		const last = first.events.at(-1);
		expect(last.changes).toEqual([
			{ field: "requirement", key: "3", label: "Get approval", from: false, to: true },
			{ field: "stage", from: "triage", to: "progress", fromLabel: "Triage", toLabel: "In progress", automatic: true },
		]);
		expect(first.events[1].changes).toEqual([{ field: "priority", from: 1, to: 3 }]);
		expect(first.log.map((entry: { text: string }) => entry.text)).toEqual(["Created", "Moved to Triage", "Priority changed to 3", 'Completed "Link a source object"', 'Completed "Add a summary"', 'Completed "Verify details"', 'Completed "Get approval"', "Moved to In progress automatically"]);
		expect(first.log.slice(-2).map((entry: { event: string }) => entry.event)).toEqual([last.id, last.id]);
		expect(after.cards[1].events).toBeUndefined();
		expect(after.cards[1].log).toEqual([{ ...created.cards[1].log[0] }]);

		await page.reload({ waitUntil: "networkidle" });
		await page.getByRole("group", { name: "In progress", exact: true }).locator(".gx-wb-card", { hasText: "Library access" }).click();
		await page.getByRole("tab", { name: "Activity", exact: true }).click();
		const groupedEvent = page.locator(`[data-event-id="${last.id}"]`);
		await groupedEvent.waitFor();
		expect(await groupedEvent.locator(".gx-wb-event-actor").textContent()).toBe(me.displayName);
		expect(await groupedEvent.locator(".gx-wb-event-changes > li").count()).toBe(2);
		expect(await groupedEvent.locator('[data-field="stage"] .gx-wb-event-to').textContent()).toBe("In progress");
		expect(await groupedEvent.locator(".gx-wb-event-auto").textContent()).toBe("Automatic");
		expect(await page.locator(".gx-wb-event").count()).toBe(6);
		expect(await page.locator(".gx-wb-log > li:not(.gx-wb-event)").count()).toBe(1);
		await page.getByRole("group", { name: "Intake", exact: true }).locator(".gx-wb-card", { hasText: "Park inspection" }).click();
		await page.getByText("Created", { exact: true }).first().waitFor();
		expect(await page.locator(".gx-wb-event").count()).toBe(0);
		expect(await page.locator(".gx-wb-log > li").count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("the server stamps new event authors, ignores spoofed identities and never rewrites stored events", async () => {
	const me = await call("/gotham/api/users/me").then((response) => response.json());
	const board = await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: "Spoof check", cards: [card("a", "Library access")] }) }).then((response) => response.json());
	const forged = { id: "forged-1", version: 1, at: "2026-12-01T10:00:00.000Z", by: "someone-else", action: "priority", changes: [{ field: "priority", from: 1, to: 2 }] };
	const put = (cards: unknown[]) => call(`/gotham/api/v1/boards/${board.id}`, { method: "PUT", body: JSON.stringify({ cards }) });
	expect((await put([{ ...board.cards[0], priority: 2, events: [forged] }])).ok).toBe(true);
	const stored = (await read(board.id)).cards[0].events;
	expect(stored).toEqual([{ ...forged, by: me.id }]);
	const rewrite = { ...forged, by: "someone-else", at: "2020-01-01T00:00:00.000Z", changes: [{ field: "priority", from: 1, to: 4 }] };
	const invalid = { id: "bad", version: 1, at: "2026-12-01T10:00:00.000Z", action: "priority", changes: [{ field: "priority", to: true }] };
	const future = { id: "future", version: 1, at: "2999-01-01T00:00:00.000Z", by: "x", action: "move", changes: [{ field: "stage", to: "triage" }] };
	expect((await put([{ ...board.cards[0], priority: 2, events: [rewrite, invalid, future] }])).ok).toBe(true);
	const again = (await read(board.id)).cards[0].events;
	expect(again.map((event: { id: string }) => event.id)).toEqual(["forged-1", "future"]);
	expect(again[0]).toEqual(stored[0]);
	expect(again[1].by).toBe(me.id);
	expect(Date.parse(again[1].at)).toBeLessThan(Date.now() + 60_000);
	expect((await put([{ ...board.cards[0], priority: 2 }])).ok).toBe(true);
	expect((await read(board.id)).cards[0].events).toEqual(stored.concat([again[1]]));
	expect((await put([{ ...board.cards[0], priority: 2, log: [{ at: "2026-12-01T09:00:00.000Z", text: "Created", by: "someone-else" }], events: [] }])).ok).toBe(true);
	const final = await read(board.id);
	expect(final.cards[0].events).toHaveLength(2);
	expect(final.cards[0].log[0].by).toBe(me.id);
}, 240_000);
