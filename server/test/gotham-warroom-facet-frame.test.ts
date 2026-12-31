import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps the facet collapse control visible while scrolling a long room list", async () => {
	const build = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const own = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham assets");
	const css = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const rooms = Array.from({ length: 40 }, (_, index) => ({ id: `room-${index}`, title: `Review ${String(index).padStart(2, "0")}`, status: "active", createdAt: "2025-01-02", updatedAt: "2025-01-02", objects: [], tasks: index === 0 ? [{ id: "task-1", text: "Check feed", owner: "user-1", done: false }] : [], log: [], members: [] }));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 400 } });
		await page.route("**/*", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/operation") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css + own });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: {}, defaults: {} } });
			if (path === "/gotham/api/v1/rooms") return route.fulfill({ json: { data: rooms } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8952/workspace/operation");
		const facets = page.getByRole("complementary", { name: "Facets" });
		const list = facets.locator(".gx-wr-facets");
		const collapse = facets.getByRole("button", { name: "Collapse facets" });
		await collapse.waitFor();
		const frameBefore = await Promise.all([page.locator(".gx-bar").boundingBox(), page.locator(".gx-wr-head").boundingBox(), facets.boundingBox(), page.locator(".gx-wr-main").boundingBox()]);
		const last = facets.getByRole("button", { name: /^Review 39/ });
		await last.focus();
		const pane = await facets.boundingBox();
		const control = await collapse.boundingBox();
		const finalRoom = await last.boundingBox();
		if (!pane || !control || !finalRoom) throw new Error("Missing facet frame");
		const scrollport = await list.evaluate((element) => ({ top: element.getBoundingClientRect().top + element.clientTop, height: element.clientHeight, scrollTop: element.scrollTop }));
		expect(scrollport.scrollTop).toBeGreaterThan(0);
		expect(await facets.evaluate((element) => element.scrollTop)).toBe(0);
		expect(finalRoom.y).toBeGreaterThanOrEqual(scrollport.top);
		expect(finalRoom.y + finalRoom.height).toBeLessThanOrEqual(scrollport.top + scrollport.height);
		expect(control.y).toBeGreaterThanOrEqual(pane.y);
		expect(control.y + control.height).toBeLessThanOrEqual(scrollport.top);
		expect(await collapse.evaluate((element) => {
			const rect = element.getBoundingClientRect();
			const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
			return element.contains(hit);
		})).toBe(true);
		expect(await Promise.all([page.locator(".gx-bar").boundingBox(), page.locator(".gx-wr-head").boundingBox(), facets.boundingBox(), page.locator(".gx-wr-main").boundingBox()])).toEqual(frameBefore);
		await last.click({ button: "right" });
		const menu = page.getByRole("menu").filter({ has: page.getByRole("menuitem", { name: "Rename room", exact: true }) });
		await menu.waitFor();
		const menuBounds = await menu.boundingBox();
		if (!menuBounds) throw new Error("Missing scrolled facet menu");
		expect(menuBounds.x).toBeGreaterThanOrEqual(0);
		expect(menuBounds.x + menuBounds.width).toBeLessThanOrEqual(1280);
		expect(menuBounds.y).toBeGreaterThanOrEqual(0);
		expect(menuBounds.y + menuBounds.height).toBeLessThanOrEqual(400);
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		expect(await Promise.all([page.locator(".gx-bar").boundingBox(), page.locator(".gx-wr-head").boundingBox(), facets.boundingBox(), page.locator(".gx-wr-main").boundingBox()])).toEqual(frameBefore);
		await collapse.click();
		const expand = facets.getByRole("button", { name: "Expand facets" });
		await expand.waitFor();
		await facets.evaluate((element) => Promise.all((element.parentElement?.getAnimations() ?? []).map((animation) => animation.finished)));
		expect((await facets.boundingBox())?.width).toBe(32);
		await expand.click();
		await collapse.waitFor();
		await facets.evaluate((element) => Promise.all((element.parentElement?.getAnimations() ?? []).map((animation) => animation.finished)));
		expect((await facets.boundingBox())?.width).toBe(200);
		await page.setViewportSize({ width: 320, height: 240 });
		await page.goto("http://localhost:8952/workspace/operation");
		await facets.getByRole("button", { name: "Expand facets" }).click();
		await collapse.waitFor();
		await facets.evaluate((element) => Promise.all((element.parentElement?.getAnimations() ?? []).map((animation) => animation.finished)));
		const compactPane = await facets.boundingBox();
		if (!compactPane) throw new Error("Missing compact facet pane");
		expect(compactPane.width).toBe(144);
		const ownerFacet = facets.getByRole("button", { name: /^user-1/ });
		await ownerFacet.focus();
		const compactPort = await list.evaluate((element) => ({ top: element.getBoundingClientRect().top + element.clientTop, height: element.clientHeight, scrollTop: element.scrollTop }));
		const ownerBounds = await ownerFacet.boundingBox();
		const compactControl = await collapse.boundingBox();
		if (!ownerBounds || !compactControl) throw new Error("Missing compact scrolled facet");
		expect(compactPort.scrollTop).toBeGreaterThan(0);
		expect(ownerBounds.y).toBeGreaterThanOrEqual(compactPort.top);
		expect(ownerBounds.y + ownerBounds.height).toBeLessThanOrEqual(compactPort.top + compactPort.height);
		expect(compactControl.y).toBeGreaterThanOrEqual(compactPane.y);
		expect(compactControl.y + compactControl.height).toBeLessThanOrEqual(compactPort.top);
		expect(await collapse.evaluate((element) => {
			const rect = element.getBoundingClientRect();
			const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
			return element.contains(hit);
		})).toBe(true);
	} finally {
		await browser.close();
	}
});
