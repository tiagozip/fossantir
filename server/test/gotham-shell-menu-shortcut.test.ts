import { beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");
let cachedBundle: Promise<{ js: string; css: string }> | undefined;

const bundle = () => {
	cachedBundle ??= (async () => {
		const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
		if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
		const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
		const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
		if (!js || !own) throw new Error("Missing Gotham bundle output");
		const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		return { js, css: `${blueprint}\n${own}` };
	})();
	return cachedBundle;
};

beforeAll(() => bundle(), 120_000);

test("File New dispatches the new command for Browser, Sheets, Slides and Workbench", async () => {
	const { js, css } = await bundle();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		for (const [route, label] of [["workspace/browser", "New browser"], ["workspace/sheets", "New sheet"], ["workspace/slidesHomeApp", "New deck"], ["workspace/targetWorkbench", "New board"]]) {
			await page.goto(`${server.url}${route}`);
			await page.locator(".gx-bar").waitFor();
			await page.evaluate(() => {
				(window as unknown as { __cmds?: string[] }).__cmds = [];
				window.addEventListener("gotham:command", (event) => {
					(window as unknown as { __cmds?: string[] }).__cmds?.push((event as CustomEvent<string>).detail);
				});
			});
			await page.getByRole("button", { name: "File", exact: true }).click();
			await page.getByRole("menuitem", { name: label, exact: true }).click();
			expect(await page.evaluate(() => (window as unknown as { __cmds?: string[] }).__cmds)).toEqual(["new"]);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("File New is disabled when the app has no new-file or reset action", async () => {
	const { js, css } = await bundle();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		for (const [route, label, disabled] of [["logx", "New logx", true], ["maverick", "New maverick", true], ["fmv-player", "New video", true], ["satellites", "New satellites", true], ["dossier", "New dossier", false], ["graph", "New graph", false]] as const) {
			await page.goto(`${server.url}workspace/${route}`);
			await page.locator(".gx-bar").waitFor();
			await page.getByRole("button", { name: "File", exact: true }).click();
			const item = page.getByRole("menuitem", { name: label, exact: true });
			expect(await item.getAttribute("aria-disabled")).toBe(disabled ? "true" : null);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("File New channel dispatches the app command instead of navigating to the same route", async () => {
	const { js, css } = await bundle();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/gothamChatApp`);
		await page.locator(".gx-bar-chat").waitFor();
		await page.evaluate(() => {
			(window as unknown as { __cmds?: string[] }).__cmds = [];
			window.addEventListener("gotham:command", (event) => {
				(window as unknown as { __cmds?: string[] }).__cmds?.push((event as CustomEvent<string>).detail);
			});
		});
		await page.getByRole("button", { name: "File", exact: true }).click();
		await page.getByRole("menuitem", { name: "New channel", exact: true }).click();
		expect(await page.evaluate(() => (window as unknown as { __cmds?: string[] }).__cmds)).toEqual(["new"]);
		expect(new URL(page.url()).pathname).toBe("/workspace/gothamChatApp");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("File and Exploration New dispatch a reset to the already open Explorer", async () => {
	const { js, css } = await bundle();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/objectExplorer`);
		await page.locator(".gx-bar-explorer").waitFor();
		await page.evaluate(() => {
			(window as unknown as { __cmds?: string[] }).__cmds = [];
			window.addEventListener("gotham:command", (event) => {
				(window as unknown as { __cmds?: string[] }).__cmds?.push((event as CustomEvent<string>).detail);
			});
		});
		for (const [menu, item] of [["File", "New object explorer"], ["Exploration", "New exploration"]]) {
			await page.getByRole("button", { name: menu, exact: true }).click();
			await page.getByRole("menuitem", { name: item, exact: true }).click();
		}
		expect(await page.evaluate(() => (window as unknown as { __cmds?: string[] }).__cmds)).toEqual(["new", "new"]);
		expect(new URL(page.url()).pathname).toBe("/workspace/objectExplorer");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("shell Save is disabled when the active app has no save command", async () => {
	const { js, css } = await bundle();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		for (const route of ["gothamChatApp", "inboxApp", "operation", "objectExplorer", "gotham-settings", "dossier", "objectExplorer?type=people", "graph"]) {
			await page.goto(`${server.url}workspace/${route}`);
			await page.locator(".gx-bar").waitFor();
			for (const trigger of ["File", "Quick actions"]) {
				await page.getByRole("button", { name: trigger, exact: true }).click();
				const save = page.getByRole("menuitem", { name: "Save", exact: true });
				expect(await save.getAttribute("aria-disabled")).toBe(route === "graph" || route.includes("type=people") ? null : "true");
				const menu = save.locator("xpath=ancestor::*[@role='menu']");
				await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem" || document.activeElement?.getAttribute("role") === "menu");
				await page.keyboard.press("Escape");
				await menu.waitFor({ state: "detached", timeout: 5_000 }).catch(async () => {
					throw new Error(`${route}/${trigger}: Escape left menu visible; focus=${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 180))}`);
				});
			}
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("disabled apps do not offer commands without mounted handlers", async () => {
	const { js, css } = await bundle();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: { gaia: { enabled: false }, chat: { enabled: false } }, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		for (const [route, menu, command] of [["gaiaHomeApp", "Map", "Toggle timeline"], ["gothamChatApp", "Selection", "Find in conversation"]] as const) {
			await page.goto(`${server.url}workspace/${route}`);
			await page.getByText("This app is turned off").waitFor();
			await page.getByRole("button", { name: menu, exact: true }).click();
			const row = page.getByRole("menuitem", { name: command, exact: true });
			expect(await row.getAttribute("aria-disabled")).toBe("true");
			await page.keyboard.press("Escape");
			await page.getByRole("button", { name: "File", exact: true }).click();
			expect(await page.getByRole("menuitem", { name: "Copy link", exact: true }).getAttribute("aria-disabled")).toBeNull();
			await page.keyboard.press("Escape");
			await page.getByRole("button", { name: "View", exact: true }).click();
			expect(await page.getByRole("menuitem", { name: "Reload", exact: true }).getAttribute("aria-disabled")).toBeNull();
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("releasing held Space after Escape does not reopen launcher or Quick actions", async () => {
	const { js, css } = await bundle();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		await page.locator(".gx-bar").waitFor();
		for (const [button, menu] of [["Open applications", ".gx-launcher-menu"], ["Quick actions", ".gx-quick-menu"]] as const) {
			const trigger = page.getByRole("button", { name: button, exact: true });
			await trigger.focus();
			await page.keyboard.down("Space");
			await page.waitForFunction((selector) => !!document.activeElement?.closest(selector), menu);
			await page.keyboard.press("Escape");
			await page.locator(menu).waitFor({ state: "detached" });
			await page.waitForFunction((label) => document.activeElement?.getAttribute("aria-label") === label, button);
			await page.keyboard.up("Space");
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			expect(await page.locator(menu).count()).toBe(0);
			expect(await trigger.evaluate((node) => document.activeElement === node)).toBe(true);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("Tab exits an open shell File menu without trapping focus or leaving it expanded", async () => {
	const { js, css } = await bundle();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/gothamChatApp`);
		await page.locator(".gx-bar-chat").waitFor();
		const file = page.getByRole("button", { name: "File", exact: true });
		for (const key of ["Tab", "Shift+Tab"]) {
			await file.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.press(key);
			await page.waitForFunction(() => document.querySelector('[aria-label="Menu"] button:first-child')?.getAttribute("aria-expanded") !== "true");
			await page.locator(".gx-app-menu").waitFor({ state: "detached" });
			expect(await page.locator(".gx-app-menu").count()).toBe(0);
			expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-popover"))).toBe(false);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

const withHandoffPage = async (run: (page: import("playwright").Page, origin: URL, navigations: string[]) => Promise<void>) => {
	const { js, css } = await bundle();
	const navigations: string[] = [];
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/workspace/functions" || path === "/workspace/ontology" || path === "/workspace/compass") {
				navigations.push(path);
				return new Response('<!doctype html><h1>Foundry destination</h1>', { headers: { "content-type": "text/html" } });
			}
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await run(page, server.url, navigations);
	} finally {
		await browser.close();
		server.stop(true);
	}
};

test.each([["Functions", "/workspace/functions"], ["Ontology manager", "/workspace/ontology"]])("Explorer Develop opens %s in Foundry", (label, path) => withHandoffPage(async (page, origin, navigations) => {
	await page.goto(`${origin}workspace/objectExplorer`);
	await page.getByRole("button", { name: "Develop", exact: true }).click();
	await Promise.all([
		page.waitForURL(`**${path}`),
		page.getByRole("menuitem", { name: label, exact: true }).click(),
	]);
	await page.getByRole("heading", { name: "Foundry destination" }).waitFor({ timeout: 5000 });
	expect(await page.locator(".gx-bar").count()).toBe(0);
	await page.goBack();
	await page.getByRole("button", { name: "Develop", exact: true }).waitFor();
	expect(new URL(page.url()).pathname).toBe("/workspace/objectExplorer");
	expect(navigations).toEqual([path]);
}), 60_000);

test("Explorer Develop opens Functions in a new tab on Control-click", () => withHandoffPage(async (page, origin, navigations) => {
	await page.goto(`${origin}workspace/objectExplorer`);
	await page.getByRole("button", { name: "Develop", exact: true }).click();
	const [tab] = await Promise.all([
		page.context().waitForEvent("page"),
		page.getByRole("menuitem", { name: "Functions", exact: true }).click({ modifiers: ["Control"] }),
	]);
	await tab.getByRole("heading", { name: "Foundry destination" }).waitFor();
	expect(new URL(tab.url()).pathname).toBe("/workspace/functions");
	expect(new URL(page.url()).pathname).toBe("/workspace/objectExplorer");
	expect(navigations).toEqual(["/workspace/functions"]);
}), 60_000);

test.each([["Support", "workspace/graph"], ["Help", "workspace/gaiaHomeApp?home=1"], ["Open applications", "workspace/graph"]])("%s opens Foundry in Compass", (trigger, route) => withHandoffPage(async (page, origin, navigations) => {
	await page.goto(`${origin}${route}`, { waitUntil: "domcontentloaded" });
	await page.getByRole("button", { name: trigger, exact: true }).click();
	await Promise.all([
		page.waitForURL("**/workspace/compass?foundry=1"),
		page.getByRole("menuitem", { name: "Open Foundry", exact: true }).click(),
	]);
	await page.getByRole("heading", { name: "Foundry destination" }).waitFor();
	expect(await page.locator(".gx-bar").count()).toBe(0);
	await page.goBack({ waitUntil: "domcontentloaded" });
	await page.locator(".gx-bar").waitFor();
	const returned = new URL(page.url());
	expect(`${returned.pathname}${returned.search}`).toBe(`/${route}`);
	expect(navigations).toEqual(["/workspace/compass"]);
}), 60_000);

test("the launcher opens Gotham in place or in a new tab", () => withHandoffPage(async (page, origin, navigations) => {
	await page.goto(`${origin}workspace/graph`);
	await page.getByRole("button", { name: "Open applications", exact: true }).click();
	const before = await page.evaluate(() => history.length);
	await page.getByRole("menuitem", { name: "Graph", exact: true }).click();
	expect(await page.evaluate(() => history.length)).toBe(before);
	await page.getByRole("button", { name: "Open applications", exact: true }).click();
	const [graphTab] = await Promise.all([
		page.context().waitForEvent("page"),
		page.getByRole("menuitem", { name: "Chat", exact: true }).click({ modifiers: ["Control"] }),
	]);
	await graphTab.locator(".gx-bar-chat").waitFor();
	expect(new URL(graphTab.url()).pathname).toBe("/workspace/gothamChatApp");
	expect(new URL(page.url()).pathname).toBe("/workspace/graph");
	await page.getByRole("button", { name: "Open applications", exact: true }).click();
	const [middleTab] = await Promise.all([
		page.context().waitForEvent("page"),
		page.getByRole("menuitem", { name: "Chat", exact: true }).click({ button: "middle" }),
	]);
	await middleTab.locator(".gx-bar-chat").waitFor();
	expect(new URL(middleTab.url()).pathname).toBe("/workspace/gothamChatApp");
	expect(new URL(page.url()).pathname).toBe("/workspace/graph");
	await middleTab.close();
	await graphTab.close();
	if (await page.locator(".gx-launcher-menu").count()) await page.keyboard.press("Escape");
	await page.locator(".gx-launcher-menu").waitFor({ state: "detached" });
	await page.getByRole("button", { name: "Open applications", exact: true }).click();
	await page.getByRole("menuitem", { name: "Chat", exact: true }).click();
	await page.locator(".gx-bar-chat").waitFor();
	expect(new URL(page.url()).pathname).toBe("/workspace/gothamChatApp");
	await page.goBack();
	await page.locator(".gx-bar-graph").waitFor();
	expect(new URL(page.url()).pathname).toBe("/workspace/graph");
	expect(navigations).toEqual([]);
}), 60_000);

test("ctrl space reaches search while a shell menu is open", async () => {
	const { js, css } = await bundle();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		await page.locator(".gx-bar").waitFor();
		const search = page.getByRole("textbox", { name: "Search", exact: true });
		await search.fill("harbor");
		for (const variant of ["composition", "legacy"]) {
			const snapshot = await page.evaluate((variant) => {
				const input = document.createElement("textarea");
				input.value = "Draft text";
				document.querySelector(".gx-main")?.append(input);
				input.focus();
				const event = new KeyboardEvent("keydown", { key: " ", code: "Space", ctrlKey: true, bubbles: true, cancelable: true, isComposing: variant === "composition", keyCode: variant === "legacy" ? 229 : 32 });
				input.dispatchEvent(event);
				return new Promise<{ focused: boolean; value: string; prevented: boolean }>((resolve) => requestAnimationFrame(() => {
					resolve({ focused: document.activeElement === input, value: input.value, prevented: event.defaultPrevented });
					input.remove();
				}));
			}, variant);
			expect(snapshot).toEqual({ focused: true, value: "Draft text", prevented: false });
		}
		await page.evaluate(() => {
			(window as unknown as { __commands?: string[] }).__commands = [];
			window.addEventListener("gotham:command", (event) => (window as unknown as { __commands?: string[] }).__commands?.push((event as CustomEvent<string>).detail));
		});
		for (const [name, menu] of [["Open applications", ".gx-launcher-menu"], ["Artifact actions", ".gx-artifact-list-frame"], ["File", ".gx-app-menu"], ["Quick actions", ".gx-quick-menu"], ["Recent activity", ".gx-recent-list-frame"]] as const) {
			await page.getByRole("button", { name, exact: true }).click();
			await page.locator(menu).waitFor();
			if (name === "File") await page.getByRole("menuitem", { name: "New graph", exact: true }).focus();
			if (name === "Open applications") await page.getByRole("menuitem", { name: "Chat", exact: true }).focus();
			await page.keyboard.press("Control+Space");
			await page.locator(menu).waitFor({ state: "detached" });
			expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
			expect(await search.evaluate((el) => (el as HTMLInputElement).selectionEnd - ((el as HTMLInputElement).selectionStart ?? 0))).toBe(6);
			expect(await page.evaluate(() => (window as unknown as { __commands?: string[] }).__commands)).toEqual([]);
			expect(new URL(page.url()).pathname).toBe("/workspace/graph");
			expect(page.context().pages()).toHaveLength(1);
		}
		await page.goto(`${server.url}workspace/operation`);
		await page.locator(".gx-bar").waitFor();
		await page.locator(".gx-bar-menus .gx-bar-menu").first().click();
		await page.getByRole("menuitem", { name: "New room", exact: true }).click();
		await page.getByRole("dialog", { name: "New room" }).waitFor({ timeout: 5_000 });
		expect(await page.getByRole("dialog", { name: "New room" }).count()).toBe(1);
		const dialog = page.getByRole("dialog", { name: "New room" });
		await page.locator(".bp6-dialog-container.bp6-overlay-enter-done").waitFor();
		await dialog.locator("input").first().focus();
		await page.keyboard.press("Control+Space");
		expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached" });
		await page.keyboard.press("Control+Space");
		expect(await page.getByRole("textbox", { name: "Search", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
