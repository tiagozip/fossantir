import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

const root = join(import.meta.dir, "../..");
const mounted = async (check: (page: Page) => Promise<void>) => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
		if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
		if (path.endsWith("/prefs")) return Response.json({ stars: [] });
		if (path === "/gotham/api/v1/graphs/fixture-graph") return Response.json({ id: "fixture-graph", title: "Fixture graph", nodes: [], edges: [] });
		if (path === "/compass/api/resources/fixture-graph") return Response.json({ rid: "fixture-graph", name: "Fixture graph", namedAncestors: [{ rid: "ri.compass.main.folder.home", name: "Home" }, { rid: "fixture-graph", name: "Fixture graph" }] });
		if (path.startsWith("/gotham/api/") || path.startsWith("/compass/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		page.setDefaultTimeout(30_000);
		await page.goto(`${server.url}workspace/graph?graph=fixture-graph`, { waitUntil: "domcontentloaded" });
		await page.getByRole("navigation", { name: "Location in Compass" }).getByText("Home").waitFor();
		await check(page);
	} finally {
		await browser.close();
		server.stop(true);
	}
};

test("Artifact pointer dismissal preserves the clicked shell control and Save action", () => mounted(async (page) => {
	const caret = page.getByRole("button", { name: "Artifact actions", exact: true });
	await page.evaluate(() => {
		(window as unknown as { commands: string[] }).commands = [];
		addEventListener("gotham:command", (event) => (window as unknown as { commands: string[] }).commands.push((event as CustomEvent<string>).detail));
	});
	await caret.click();
	await page.waitForFunction(() => document.activeElement?.matches(".gx-artifact-list-frame [role=menuitem]"));
	const search = page.getByRole("textbox", { name: "Search", exact: true });
	await search.click();
	await page.locator(".gx-artifact-list-frame").waitFor({ state: "detached" });
	expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
	await caret.click();
	const save = page.getByRole("menuitem", { name: "Save", exact: true });
	await save.focus();
	await page.keyboard.press("Enter");
	await page.locator(".gx-artifact-list-frame").waitFor({ state: "detached" });
	expect(await page.evaluate(() => (window as unknown as { commands: string[] }).commands)).toEqual(["save"]);
	expect(await caret.evaluate((el) => el === document.activeElement)).toBe(true);
}), 60_000);

const openMenu = async (page: Page) => {
	const caret = page.getByRole("button", { name: "Artifact actions", exact: true });
	await caret.focus();
	await page.keyboard.press("Enter");
	await page.waitForFunction(() => document.activeElement?.matches(".gx-artifact-list-frame [role=menuitem]"));
	return caret;
};

test("Artifact opening gives focus directly to a menu item before Escape", () => mounted(async (page) => {
	const caret = page.getByRole("button", { name: "Artifact actions", exact: true });
	await page.evaluate(() => {
		document.addEventListener("focusin", (event) => {
			if (!(event.target instanceof HTMLElement) || !event.target.closest(".bp6-overlay")) return;
			document.documentElement.dataset.firstArtifactFocus ??= event.target.getAttribute("role") ?? event.target.className;
		});
	});
	await caret.focus();
	await page.keyboard.press("Enter");
	await page.waitForFunction(() => document.documentElement.dataset.firstArtifactFocus !== undefined);
	expect(await page.locator("html").getAttribute("data-first-artifact-focus")).toBe("menuitem");
	await page.keyboard.press("Escape");
	await page.locator(".gx-artifact-list-frame").waitFor({ state: "detached" });
	expect(await caret.evaluate((el) => document.activeElement === el)).toBe(true);
}), 60_000);

test("same-app browser history discards the open Artifact disclosure", () => mounted(async (page) => {
	const initial = page.url();
	await page.evaluate(() => history.pushState(null, "", "#fixture-history"));
	const caret = await openMenu(page);
	const menu = page.locator(".gx-artifact-list-frame");
	expect(await caret.getAttribute("aria-expanded")).toBe("true");
	await page.goBack();
	await page.waitForURL(initial);
	await menu.waitFor({ state: "detached" });
	expect(await caret.getAttribute("aria-expanded")).toBe("false");
	await page.goForward();
	await page.waitForURL(`${initial}#fixture-history`);
	expect(await caret.getAttribute("aria-expanded")).toBe("false");
	expect(await menu.count()).toBe(0);
	await openMenu(page);
	expect(await caret.getAttribute("aria-expanded")).toBe("true");
}), 60_000);

for (const key of ["Tab", "Shift+Tab"]) {
	for (let batch = 0; batch < 3; batch++) test(`Artifact Escape immediately followed by ${key} never reclaims focus (${batch + 1})`, () => mounted(async (page) => {
		for (let cycle = 0; cycle < 4; cycle++) {
			const caret = await openMenu(page);
			await page.keyboard.press("Escape");
			await page.keyboard.press(key);
			await page.locator(".gx-artifact-list-frame").waitFor({ state: "detached" });
			expect(await caret.evaluate((el) => document.activeElement === el)).toBe(false);
			expect(await page.evaluate(() => document.activeElement !== document.body && !document.activeElement?.closest(".bp6-portal"))).toBe(true);
		}
	}), 60_000);

	test(`Artifact ${key} alone dismisses to the adjacent shell control`, () => mounted(async (page) => {
		const caret = await openMenu(page);
		await page.keyboard.press(key);
		await page.locator(".gx-artifact-list-frame").waitFor({ state: "detached" });
		expect(await caret.evaluate((el) => document.activeElement === el)).toBe(false);
		expect(await page.evaluate(() => document.activeElement !== document.body && !document.activeElement?.closest(".bp6-portal"))).toBe(true);
	}), 60_000);
}

for (let batch = 0; batch < 2; batch++) test(`Artifact held Space dismissal stays closed and a fresh Space reopens (${batch + 1})`, () => mounted(async (page) => {
	const caret = page.getByRole("button", { name: "Artifact actions", exact: true });
	for (let cycle = 0; cycle < 4; cycle++) {
		await caret.focus();
		await page.keyboard.down("Space");
		await page.waitForFunction(() => document.activeElement?.matches(".gx-artifact-list-frame [role=menuitem]"));
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		await page.locator(".gx-artifact-list-frame").waitFor({ state: "detached" });
		expect(await caret.evaluate((el) => document.activeElement === el)).toBe(true);
		await page.keyboard.press("Space");
		await page.waitForFunction(() => document.activeElement?.matches(".gx-artifact-list-frame [role=menuitem]"));
		await page.keyboard.press("Escape");
		await page.locator(".gx-artifact-list-frame").waitFor({ state: "detached" });
	}
}), 60_000);
