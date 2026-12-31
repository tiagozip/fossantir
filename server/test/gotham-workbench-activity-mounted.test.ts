import { expect, test } from "bun:test";
import { chromium } from "playwright";

const css = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-activity-mounted.tsx`], target: "browser" });
const script = (await build.outputs.find((item) => item.path.endsWith(".js"))?.text()) ?? "";
const emitted = (await build.outputs.find((item) => item.path.endsWith(".css"))?.text()) ?? "";

const actor = "CivilianReviewer".repeat(12);
const person = "CivilianAssignee".repeat(10);
const card = {
	log: [
		{ at: "2026-12-01T09:00:00.000Z", text: "Created" },
		{ at: "2026-12-01T09:30:00.000Z", text: "Moved to Triage", by: "legacy-user" },
		{ at: "2026-12-01T10:00:00.000Z", text: 'Completed "Get approval"', event: "grouped" },
		{ at: "2026-12-01T10:00:00.000Z", text: "Moved to Review automatically", event: "grouped" },
	],
	events: [
		{
			id: "grouped",
			version: 1 as const,
			at: "2026-12-01T10:00:00.000Z",
			by: "actor",
			action: "requirement" as const,
			changes: [
				{ field: "requirement" as const, key: "3", label: "Get approval", from: false, to: true },
				{ field: "stage" as const, from: "triage", to: "review", fromLabel: "Triage", toLabel: "Review", automatic: true },
			],
		},
		{
			id: "assigned",
			version: 1 as const,
			at: "2026-12-01T11:00:00.000Z",
			by: "actor",
			action: "assignment" as const,
			changes: [{ field: "assignee" as const, from: "previous", to: "next" }, { field: "priority" as const, from: 1, to: 3 }],
		},
		{ id: "single", version: 1 as const, at: "2026-12-01T12:00:00.000Z", by: "actor", action: "move" as const, changes: [{ field: "stage" as const, from: "review", to: "done", fromLabel: `Review${"Stage".repeat(20)}`, toLabel: "Done" }] },
	],
};
const people = { actor, previous: person, next: `${person}Next`, "legacy-user": "Legacy User" };

test("mounted Activity renders actor header, event body and subordinate changes beside legacy rows inside a compact pane", async () => {
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			return new Response(
				`<!doctype html><html class="bp6-dark"><head><style>${blueprint}${css}${emitted}</style></head><body class="bp6-dark"><aside class="gx-wb-panel" style="width:320px"><div id="root"></div></aside><script>window.__activity=${JSON.stringify({ card, people })}</script><script type="module" src="/app.js"></script></body></html>`,
				{ headers: { "content-type": "text/html" } },
			);
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 440, height: 700 }, locale: "en-US", timezoneId: "UTC" });
		await page.goto(`http://127.0.0.1:${server.port}/`);
		await page.locator(".gx-wb-event").first().waitFor();
		const events = page.locator(".gx-wb-event");
		expect(await events.count()).toBe(3);
		expect(await page.locator(".gx-wb-log > li").evaluateAll((items) => items.map((item) => item.getAttribute("data-event-id") ?? "legacy"))).toEqual(["single", "assigned", "grouped", "legacy", "legacy"]);
		const grouped = page.locator('[data-event-id="grouped"]');
		expect(await grouped.locator(".gx-wb-event-actor").textContent()).toBe(actor);
		expect(await grouped.locator(".gx-wb-event-title").textContent()).toBe('Completed "Get approval"');
		expect(await grouped.locator(".gx-wb-event-changes > li").evaluateAll((items) => items.map((item) => item.getAttribute("data-field")))).toEqual(["requirement", "stage"]);
		expect(await grouped.locator('[data-field="stage"] .gx-wb-event-from').textContent()).toBe("Triage");
		expect(await grouped.locator('[data-field="stage"] .gx-wb-event-to').textContent()).toBe("Review");
		expect(await grouped.locator('[data-field="requirement"] .gx-wb-event-to').textContent()).toBe("Complete");
		const assigned = page.locator('[data-event-id="assigned"]');
		expect(await assigned.locator('[data-field="assignee"] .gx-wb-event-from').textContent()).toBe(person);
		expect(await assigned.locator('[data-field="assignee"] .gx-wb-event-to').textContent()).toBe(`${person}Next`);
		expect(await assigned.locator('[data-field="priority"] .gx-wb-event-to').textContent()).toBe("Priority 3");
		expect(await assigned.locator(".gx-wb-event-title").textContent()).toBe(`Assigned to ${person}Next`);
		const single = page.locator('[data-event-id="single"]');
		expect(await single.locator(".gx-wb-event-changes").count()).toBe(0);
		expect(await single.locator(".gx-wb-event-title").textContent()).toBe(`Moved to Donewas Review${"Stage".repeat(20)}`);
		expect(await single.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		const bodyBox = await grouped.locator(".gx-wb-event-body").boundingBox();
		const itemBox = await grouped.boundingBox();
		if (!bodyBox || !itemBox) throw new Error("event body must be visible");
		expect(Math.round(bodyBox.x - itemBox.x)).toBe(39);
		expect(Math.round(itemBox.x + itemBox.width - bodyBox.x - bodyBox.width)).toBe(17);
		const head = await grouped.locator(".gx-wb-event-head").evaluate((el) => getComputedStyle(el).backgroundColor);
		const body = await grouped.locator(".gx-wb-event-body").evaluate((el) => getComputedStyle(el).backgroundColor);
		expect(body).toBe("rgb(56, 62, 71)");
		expect(await grouped.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(37, 42, 49)");
		expect(head).toBe("rgba(0, 0, 0, 0)");
		expect(await page.locator(".gx-wb-log").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		for (const item of await events.all()) expect(await item.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		const legacy = page.locator(".gx-wb-log > li:not(.gx-wb-event)");
		expect(await legacy.count()).toBe(2);
		expect(await legacy.last().textContent()).toContain("Created");
		expect(await legacy.first().locator(".gx-wb-log-text").textContent()).toContain("Legacy UserMoved to Triage");
		expect(await legacy.first().evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(56, 62, 71)");
		expect(await page.getByText("Moved to Review automatically").count()).toBe(0);
		expect(await grouped.locator('[data-field="stage"] .gx-wb-event-auto').textContent()).toBe("Automatic");
		expect(await grouped.locator('[data-field="requirement"] .gx-wb-event-auto').count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
