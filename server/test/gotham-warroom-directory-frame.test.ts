import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps directory result popovers inside compact viewports with internal scrolling", async () => {
	const build = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const own = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham assets");
	const css = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const people = Array.from({ length: 8 }, (_, index) => ({ id: `user-${index}`, username: `op${index}`, displayName: `Operator ${String(index).padStart(2, "0")}`, email: `op${index}@example.com`, initials: `O${index}` }));
	const groups = Array.from({ length: 4 }, (_, index) => ({ id: `group-${index}`, name: `Team ${index}`, description: `Watch ${index}`, members: [people[0]] }));
	const rooms = [{ id: "room-1", title: "Harbor review", status: "active", createdAt: "2025-01-02", updatedAt: "2025-01-02", objects: [], tasks: [{ id: "task-1", text: "Verify relay", owner: "user-0", done: false }], log: [], members: ["user-0"] }];
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
		await page.route("**/*", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/operation") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css + own });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: {}, defaults: {} } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: people[0] });
			if (path === "/gotham/api/users") return route.fulfill({ json: { data: people } });
			if (path === "/gotham/api/groups") return route.fulfill({ json: { data: groups } });
			if (path === "/gotham/api/v1/rooms") return route.fulfill({ json: { data: rooms } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8952/workspace/operation");
		const header = page.locator(".gx-wr-head");
		await header.getByRole("button", { name: "Room members" }).click();
		const members = page.locator(".gx-wr-members");
		await members.waitFor();
		await members.locator("input").click();
		const menu = page.locator(".gx-wr-directory-results .bp6-menu");
		await menu.getByRole("option", { name: /Team 3/ }).waitFor();
		await page.waitForFunction(() => !document.querySelector(".bp6-popover-enter, .bp6-popover-appear, .bp6-overlay-enter, .bp6-overlay-appear"));
		const membersBounds = await menu.boundingBox();
		if (!membersBounds) throw new Error("Missing members directory menu");
		expect(membersBounds.x).toBeGreaterThanOrEqual(0);
		expect(membersBounds.x + membersBounds.width).toBeLessThanOrEqual(320);
		expect(membersBounds.y).toBeGreaterThanOrEqual(0);
		expect(membersBounds.y + membersBounds.height).toBeLessThanOrEqual(240);
		expect(await menu.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
		const lastGroup = menu.getByRole("option", { name: /Team 3/ });
		await lastGroup.scrollIntoViewIfNeeded();
		const lastGroupBounds = await lastGroup.boundingBox();
		if (!lastGroupBounds) throw new Error("Missing last group option");
		expect(lastGroupBounds.y).toBeGreaterThanOrEqual(membersBounds.y);
		expect(lastGroupBounds.y + lastGroupBounds.height).toBeLessThanOrEqual(membersBounds.y + membersBounds.height + 1);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Escape");
		await header.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.getByRole("button", { name: /Owner Operator 00/ }).click();
		const ownerInput = page.locator(".gx-wr-members input");
		await ownerInput.waitFor();
		await ownerInput.click();
		await menu.getByRole("option", { name: /Operator 07/ }).waitFor();
		await page.waitForFunction(() => !document.querySelector(".bp6-popover-enter, .bp6-popover-appear, .bp6-overlay-enter, .bp6-overlay-appear"));
		const ownerBounds = await menu.boundingBox();
		if (!ownerBounds) throw new Error("Missing task owner directory menu");
		expect(ownerBounds.x).toBeGreaterThanOrEqual(0);
		expect(ownerBounds.x + ownerBounds.width).toBeLessThanOrEqual(320);
		expect(ownerBounds.y).toBeGreaterThanOrEqual(0);
		expect(ownerBounds.y + ownerBounds.height).toBeLessThanOrEqual(240);
		expect(await menu.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
	} finally {
		await browser.close();
	}
});
