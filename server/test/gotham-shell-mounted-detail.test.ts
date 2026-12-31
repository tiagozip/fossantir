import { afterAll, beforeAll, expect, onTestFinished, test } from "bun:test";
import { join } from "node:path";
import { type Browser, type Page, chromium } from "playwright";

const root = join(import.meta.dir, "../..");
let server: ReturnType<typeof Bun.serve>;
let browser: Browser;
let hasFonts = false;
const preferences = new Map<string, { stars: unknown[] }>();

beforeAll(async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	const fontNames = ["63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23", "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11", "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"];
	hasFonts = (await Promise.all(fontNames.map((name) => Bun.file(join(root, "bundles/frontend", `${name}.woff2`)).exists()))).every(Boolean);
	const fontCss = hasFonts ? fontNames.map((name, i) => `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${[400, 600, 700][i]};src:url(/fonts/${name}.woff2) format("woff2")}`).join("\n") : "";
	if (!hasFonts) console.log("shell mounted detail: optional corpus fonts absent; testing fallback typography");

	server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${fontCss}\n${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css" } });
			if (hasFonts && fontNames.some((name) => path === `/fonts/${name}.woff2`)) return new Response(Bun.file(join(root, "bundles/frontend", path.slice("/fonts/".length))), { headers: { "content-type": "font/woff2" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) {
				const token = request.headers.get("cookie")?.match(/(?:^|;\s*)mounted-detail=([^;]+)/)?.[1];
				const prefs = token && preferences.get(token);
				if (!prefs) return new Response("Missing test context", { status: 400 });
				if (request.method === "PUT") prefs.stars = ((await request.json()) as { stars?: unknown[] }).stars ?? prefs.stars;
				return Response.json(prefs);
			}
			if (path === "/gotham/api/v1/graphs") return Response.json({ data: [{ id: "detail-graph", title: "Detail review", updatedAt: "2026-11-29T12:00:00.000Z" }] });
			if (path === "/gotham/api/v1/graphs/detail-graph") return Response.json({ id: "detail-graph", title: "Detail review", nodes: [], edges: [] });
			if (path === "/compass/api/resources/detail-graph") return Response.json({ rid: "detail-graph", name: "Detail review", type: "otgraph-otgraph", namedAncestors: [] });
			if (path === "/compass/api/search") return Response.json([{ result: { rid: "detail-graph", name: "Detail review", path: `/Home/${"Regional analysis/".repeat(12)}Detail review` } }]);
			if (path === "/compass/api/roles") return Response.json({ resourceRolesResultMap: { "detail-graph": { grants: [{ role: "compass:view", principal: { type: "EVERYONE" } }] } } });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	try {
		browser = await chromium.launch();
	} catch (error) {
		server.stop(true);
		throw error;
	}
}, 240_000);

afterAll(async () => {
	try {
		await browser?.close();
	} finally {
		server?.stop(true);
		preferences.clear();
	}
}, 240_000);

const mountedTest = (name: string, run: (page: Page) => Promise<void>, viewport = { width: 1280, height: 800 }) => {
	test(name, async () => {
		if (!browser.isConnected()) browser = await chromium.launch();
		const activeBrowser = browser;
		const contextReady = activeBrowser.newContext({ viewport });
		const token = crypto.randomUUID();
		preferences.set(token, { stars: [] });
		onTestFinished(async () => {
			try {
				const context = await contextReady.catch(() => undefined);
				if (context && activeBrowser.isConnected()) await context.close();
			} catch (error) {
				if (activeBrowser.isConnected()) throw error;
			} finally {
				preferences.delete(token);
			}
		});
		const context = await contextReady;
		await context.addCookies([{ name: "mounted-detail", value: token, url: server.url.toString() }]);
		const page = await context.newPage();
		await run(page);
	}, 60_000);
};

const openGraph = async (page: Page) => {
	await page.goto(`${server.url}workspace/graph`);
	await page.locator(".gx-bar").waitFor();
	if (hasFonts) await page.evaluate(() => Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`))));
};

mountedTest("mounted shell preserves regular bar labels and font weights", async (page) => {
	await openGraph(page);
	if (hasFonts) {
		expect(await page.evaluate(() => [...document.fonts].filter((font) => font.family === "source-sans-pro" && font.status === "loaded").map((font) => font.weight).sort())).toEqual(["400", "600", "700"]);
	}
	expect(await page.locator(".gx-bar-menus .gx-bar-menu").first().evaluate((el) => ({ weight: getComputedStyle(el).fontWeight, color: getComputedStyle(el).color, left: getComputedStyle(el).paddingLeft, right: getComputedStyle(el).paddingRight }))).toEqual({ weight: "400", color: "rgb(246, 247, 249)", left: "7px", right: "7px" });
	expect(await page.locator(".gx-bar-share").evaluate((el) => ({ weight: getComputedStyle(el).fontWeight, color: getComputedStyle(el).color }))).toEqual({ weight: "400", color: "rgb(143, 153, 168)" });
});

mountedTest("mounted shell preserves compact idle and favorited artifact icons", async (page) => {
	await openGraph(page);
	const miniDetail = async () => page.locator(".gx-bar-artifact .gx-bar-mini").evaluateAll((buttons) => buttons.map((button) => {
		const box = button.getBoundingClientRect();
		const svg = button.querySelector("svg") as SVGElement;
		return { label: button.getAttribute("aria-label"), size: `${Math.round(box.width)}x${Math.round(box.height)}`, radius: getComputedStyle(button).borderRadius, icon: `${getComputedStyle(svg).width}x${getComputedStyle(svg).height}`, color: getComputedStyle(button).color };
	}));
	const idleMinis = await miniDetail();
	expect(idleMinis.find((detail) => detail.label === "Add to favorites")).toEqual({ label: "Add to favorites", size: "20x20", radius: "2px", icon: "13pxx13px", color: "rgb(143, 153, 168)" });
	for (const detail of idleMinis) expect({ size: detail.size, radius: detail.radius, icon: detail.icon }).toEqual({ size: "20x20", radius: "2px", icon: "13pxx13px" });
	await page.getByRole("button", { name: "Add to favorites", exact: true }).click();
	await page.getByRole("button", { name: "Remove from favorites", exact: true }).waitFor();
	expect((await miniDetail()).find((detail) => detail.label === "Remove from favorites")).toEqual({ label: "Remove from favorites", size: "20x20", radius: "2px", icon: "13pxx13px", color: "rgb(251, 179, 96)" });
});

mountedTest("mounted shell uses consistent action tooltips", async (page) => {
	await openGraph(page);
	const tooltipDetail = [];
	for (const name of ["Copy link", "Quick actions", "Recent activity"]) {
		await page.mouse.move(640, 600);
		await page.getByRole("button", { name, exact: true }).hover();
		const tooltip = page.locator(".bp6-tooltip .bp6-popover-content").first();
		await tooltip.waitFor();
		tooltipDetail.push(await tooltip.evaluate((element) => ({ text: element.textContent, font: getComputedStyle(element).fontSize, radius: getComputedStyle(element).borderRadius })));
		await page.mouse.move(640, 600);
		await tooltip.waitFor({ state: "hidden" });
	}
	expect(new Set(tooltipDetail.map((detail) => `${detail.font}/${detail.radius}`)).size).toBe(1);
	expect(tooltipDetail.map((detail) => detail.text)).toEqual(["Copy link", "Quick actions", "Recent activity"]);
});

for (const [trigger, selector] of [["Open applications", ".gx-launcher-menu"], ["Quick actions", ".gx-quick-menu"]] as const) {
	mountedTest(`mounted shell preserves ${trigger} menu row details`, async (page) => {
		await openGraph(page);
		await page.getByRole("button", { name: trigger, exact: true }).click();
		const menu = page.locator(selector);
		await menu.waitFor();
		const rows = await menu.locator(".bp6-menu-item").evaluateAll((items) => items.filter((item) => item.querySelector("svg")).map((item) => {
			const svg = item.querySelector("svg") as SVGElement;
			const style = getComputedStyle(item);
			return { size: getComputedStyle(svg).width, height: getComputedStyle(svg).height, line: style.lineHeight, min: style.minHeight, radius: style.borderRadius };
		}));
		expect(rows.length).toBeGreaterThan(10);
		for (const row of rows) expect(row).toEqual({ size: "14px", height: "14px", line: "18px", min: "26px", radius: "2px" });
		if (trigger === "Open applications") {
			const selected = menu.locator(".bp6-menu-item.bp6-active");
			expect(await selected.innerText()).toBe("Graph");
			expect(await selected.evaluate((item) => {
				const icon = item.querySelector(".bp6-menu-item-icon") as HTMLElement;
				return { text: getComputedStyle(item).color, icon: getComputedStyle(icon).color, background: getComputedStyle(item).backgroundColor };
			})).toEqual({ text: "rgb(138, 187, 255)", icon: "rgb(138, 187, 255)", background: "rgba(45, 114, 210, 0.2)" });
		}
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "detached" });
	});
}

mountedTest("mounted shell preserves recent activity date, icon and link details", async (page) => {
	await openGraph(page);
	await page.getByRole("button", { name: "Recent activity", exact: true }).click();
	const recent = page.locator(".gx-recent-menu[role=menu]");
	const row = recent.getByRole("menuitem", { name: /Detail review/ });
	await row.waitFor();
	expect(await row.evaluate((item) => {
		const label = item.querySelector(".bp6-menu-item-label");
		const icon = item.querySelector("svg");
		if (!label || !icon) throw new Error("Recent item must have a date and icon");
		return { font: getComputedStyle(item).fontSize, height: item.getBoundingClientRect().height, labelFont: getComputedStyle(label).fontSize, labelColor: getComputedStyle(label).color, numerals: getComputedStyle(label).fontVariantNumeric, icon: getComputedStyle(icon).width };
	})).toEqual({ font: "13px", height: 26, labelFont: "12px", labelColor: "rgb(143, 153, 168)", numerals: "tabular-nums", icon: "14px" });
	expect(await row.getAttribute("href")).toBe("/workspace/graph?graph=detail-graph");
	await page.keyboard.press("Escape");
	await recent.waitFor({ state: "detached" });
});

mountedTest("mounted Recent discloses a title clipped after resizing", async (page) => {
	const title = `Regional review ${"W".repeat(110)}`;
	const favorite = `Favorite review ${"W".repeat(110)}`;
	await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { stars: [{ href: "/workspace/graph?graph=favorite-graph", title: favorite, app: "graph" }] } }));
	await page.route("**/gotham/api/v1/graphs", (route) => route.fulfill({ json: { data: [{ id: "long-graph", title, updatedAt: "2026-11-29T12:00:00.000Z" }] } }));
	await openGraph(page);
	await page.getByRole("button", { name: "Recent activity", exact: true }).click();
	const labels = page.locator(".gx-recent-list-frame .bp6-fill");
	for (const name of [title, favorite]) {
		const label = labels.filter({ hasText: name });
		await label.waitFor();
		expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
	}
	await page.setViewportSize({ width: 720, height: 550 });
	for (const name of [title, favorite]) {
		const label = labels.filter({ hasText: name });
		await label.waitFor();
		expect(await label.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
		expect(await label.getAttribute("title")).toBe(name);
	}
}, { width: 1604, height: 821 });

mountedTest("mounted shell preserves share grant details and Compass link", async (page) => {
	await page.goto(`${server.url}workspace/graph?graph=detail-graph`);
	const share = page.getByRole("button", { name: "Share", exact: true }).filter({ hasText: "Share 1" });
	await share.waitFor();
	await share.click();
	const shareMenu = page.locator(".gx-share-list-frame");
	const grant = shareMenu.getByRole("menuitem", { name: /Everyone/ });
	await grant.waitFor();
	expect(await grant.evaluate((item) => {
		const label = item.querySelector(".bp6-menu-item-label");
		const icon = item.querySelector("svg");
		if (!label || !icon) throw new Error("Share grant must have a role and icon");
		return { font: getComputedStyle(item).fontSize, height: item.getBoundingClientRect().height, label: label.textContent, labelFont: getComputedStyle(label).fontSize, labelColor: getComputedStyle(label).color, icon: getComputedStyle(icon).width };
	})).toEqual({ font: "13px", height: 26, label: "view", labelFont: "12px", labelColor: "rgb(143, 153, 168)", icon: "14px" });
	expect(await shareMenu.getByRole("menuitem", { name: "Manage sharing in Compass" }).getAttribute("href")).toBe("/workspace/compass/view/detail-graph?foundry=1");
	await page.keyboard.press("Escape");
	await shareMenu.waitFor({ state: "detached" });
});

mountedTest("mounted Account retains long identity details within the viewport", async (page) => {
	const name = `Reviewer ${"W".repeat(80)}`;
	const username = `reviewer.${"w".repeat(80)}`;
	await page.route("**/gotham/api/users/me", (route) => route.fulfill({ json: { id: "detail-user", displayName: name, username, initials: "RW", email: "reviewer@example.test" } }));
	await openGraph(page);
	await page.getByRole("button", { name: "Account", exact: true }).click();
	const menu = page.locator(".gx-account-menu");
	await menu.waitFor();
	const box = await menu.boundingBox();
	if (!box) throw new Error("Account menu must be visible");
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(320);
	const label = menu.locator(".bp6-fill").filter({ hasText: name });
	expect(await label.getAttribute("title")).toBe(name);
	const secondary = menu.locator(".bp6-menu-item-label");
	expect(await secondary.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
	expect(await secondary.locator("span").getAttribute("title")).toBe(username);
}, { width: 320, height: 550 });

mountedTest("mounted Share discloses a principal clipped after resizing", async (page) => {
	const principal = `Reviewer ${"W".repeat(12)}`;
	await page.route("**/compass/api/roles", (route) => route.fulfill({ json: { resourceRolesResultMap: { "detail-graph": { grants: [{ role: "compass:view", principal: { type: "GROUP", id: principal } }] } } } }));
	await page.goto(`${server.url}workspace/graph?graph=detail-graph`);
	await page.getByRole("button", { name: "Share", exact: true }).filter({ hasText: "Share 1" }).click();
	const label = page.locator(".gx-share-list-frame .bp6-fill").filter({ hasText: principal });
	await label.waitFor();
	expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
	await page.setViewportSize({ width: 240, height: 550 });
	expect(await label.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
	expect(await label.getAttribute("title")).toBe(principal);
}, { width: 1604, height: 821 });

mountedTest("mounted Share keeps public-link details inside a narrow viewport", async (page) => {
	const link = `/s/${"review-token-".repeat(12)}`;
	await page.route("**/gotham/api/public-links/detail-graph", (route) => route.fulfill({ json: { allowed: true, canManage: true, link: { path: link, token: "review-token", createdAt: "2026-11-29T12:00:00.000Z", publishedAt: "2026-11-29T12:00:00.000Z", expiresAt: "2026-12-29T12:00:00.000Z", views: 2 } } }));
	await page.goto(`${server.url}workspace/graph?graph=detail-graph`);
	await page.getByRole("button", { name: "Share", exact: true }).filter({ hasText: "Share 1" }).click();
	const panel = page.locator(".gx-share-panel");
	await panel.getByRole("textbox", { name: "Public link", exact: true }).waitFor();
	const box = await panel.boundingBox();
	if (!box) throw new Error("Share panel must be visible");
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(240);
	expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
	const field = panel.getByRole("textbox", { name: "Public link", exact: true });
	const copy = panel.getByRole("button", { name: "Copy public link" });
	const expiry = panel.getByRole("combobox", { name: "Link expires after" });
	for (const control of [field, copy, expiry]) {
		const rect = await control.boundingBox();
		if (!rect) throw new Error("Public link control must remain visible");
		expect(rect.x).toBeGreaterThanOrEqual(0);
		expect(rect.x + rect.width).toBeLessThanOrEqual(240);
	}
}, { width: 240, height: 550 });

mountedTest("mounted shell truncates long file paths without crowding titles on mobile", async (page) => {
	await page.goto(`${server.url}workspace/graph?graph=detail-graph`);
	await page.getByRole("button", { name: "Share", exact: true }).filter({ hasText: "Share 1" }).waitFor();
	await page.setViewportSize({ width: 390, height: 600 });
	await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
	await page.getByRole("menuitem", { name: "Open…", exact: true }).click();
	const dialog = page.getByRole("dialog");
	const fileRow = dialog.getByRole("menuitem", { name: /Detail review/ });
	await fileRow.waitFor();
	const fileDetail = await fileRow.evaluate((item) => {
		const title = item.querySelector(".bp6-fill") as HTMLElement;
		const path = item.querySelector(".bp6-menu-item-label") as HTMLElement;
		const icon = item.querySelector("svg") as SVGElement;
		return { width: item.getBoundingClientRect().width, titleWidth: title.getBoundingClientRect().width, pathWidth: path.getBoundingClientRect().width, pathScroll: path.scrollWidth, overflow: getComputedStyle(path).textOverflow, font: getComputedStyle(item).fontSize, icon: getComputedStyle(icon).width };
	});
	expect(fileDetail.titleWidth).toBeGreaterThan(90);
	expect(fileDetail.pathWidth).toBeLessThanOrEqual(fileDetail.width * 0.45);
	expect(fileDetail.pathScroll).toBeGreaterThan(fileDetail.pathWidth);
	expect(fileDetail.overflow).toBe("ellipsis");
	expect(fileDetail.font).toBe("13px");
	expect(fileDetail.icon).toBe("14px");
	await page.keyboard.press("Escape");
	await dialog.waitFor({ state: "detached" });
});

mountedTest("Gaia Home aligns the launcher contents without shrinking the button", async (page) => {
	await openGraph(page);
	const launcher = page.getByRole("button", { name: "Open applications" });
	const geometry = () => launcher.evaluate((button) => {
		const box = button.getBoundingClientRect();
		const mark = button.querySelector("img")?.getBoundingClientRect();
		const caret = button.querySelector("svg")?.getBoundingClientRect();
		if (!mark || !caret) throw new Error("Launcher must have a mark and caret");
		return [box.width, mark.left - box.left, mark.width, caret.left - box.left];
	});
	expect(await geometry()).toEqual([68, 14, 20, 42]);
	await page.evaluate(() => {
		history.pushState(null, "", "/workspace/gaiaHomeApp?home=1");
		dispatchEvent(new PopStateEvent("popstate"));
	});
	await page.locator(".gx-gh").waitFor();
	expect(await geometry()).toEqual([68, 10, 17, 34]);
});

mountedTest("mounted Gaia Home exposes the source-backed Search placeholder", async (page) => {
	await openGraph(page);
	await page.evaluate(() => {
		history.pushState(null, "", "/workspace/gaiaHomeApp?home=1");
		dispatchEvent(new PopStateEvent("popstate"));
	});
	const form = page.locator(".gx-bar-gaia .gx-bar-search");
	await form.waitFor();
	const input = page.getByRole("textbox", { name: "Search", exact: true });
	expect(await input.getAttribute("placeholder")).toBe("Search");
	const inputBox = await input.boundingBox();
	const placeholderTransform = () => input.evaluate((element) => getComputedStyle(element, "::placeholder").transform);
	expect(await placeholderTransform()).toBe("matrix(1, 0, 0, 1, 0, 3)");
	expect(await form.locator(".bp6-input-group").evaluate((element) => [getComputedStyle(element).borderLeftWidth, getComputedStyle(element).borderLeftColor])).toEqual(["1px", "rgba(0, 0, 0, 0)"]);
	expect(await form.evaluate((element) => [getComputedStyle(element).boxShadow, getComputedStyle(element).columnGap])).toEqual(["rgb(32, 36, 40) 0px 1px 0px 0px", "0px"]);
	await input.focus();
	expect(await placeholderTransform()).toBe("none");
	expect(await input.boundingBox()).toEqual(inputBox);
	expect(await form.evaluate((element) => getComputedStyle(element).boxShadow)).toBe("rgba(76, 144, 240, 0.6) 0px 0px 0px 2px");
	await page.emulateMedia({ forcedColors: "active" });
	expect(await form.evaluate((element) => ({ shadow: getComputedStyle(element).boxShadow, outline: getComputedStyle(element).outlineStyle, width: getComputedStyle(element).outlineWidth }))).toEqual({ shadow: "none", outline: "solid", width: "2px" });
	await input.blur();
	expect(await form.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
}, { width: 1604, height: 821 });

for (const [app, searchWidth] of [["gaiaHomeApp", 120], ["gothamChatApp", 120]] as const) {
	mountedTest(`mounted shell preserves ${app} search field details`, async (page) => {
		await openGraph(page);
		await page.evaluate((route) => {
			history.pushState(null, "", `/workspace/${route}`);
			dispatchEvent(new PopStateEvent("popstate"));
		}, app);
		await page.locator(app === "gaiaHomeApp" ? ".gx-bar-gaia .gx-bar-search" : ".gx-bar-chat .gx-bar-search").waitFor();
		expect(await page.getByRole("textbox", { name: "Search", exact: true }).getAttribute("placeholder")).toBe("Search");
		if (hasFonts) await page.evaluate(() => document.fonts.load("400 14px source-sans-pro"));
		expect(await page.locator(".gx-bar-search").evaluate((form) => {
			const input = form.querySelector("input");
			const icon = form.querySelector(".gx-icon");
			if (!input || !icon) throw new Error("Search must have an input and icon");
			const box = form.getBoundingClientRect();
			const inputBox = input.getBoundingClientRect();
			const iconBox = icon.getBoundingClientRect();
			const bar = form.closest(".gx-bar")?.getBoundingClientRect();
			if (!bar) throw new Error("Search must be in the app bar");
			return { width: box.width, height: box.height, top: box.top - bar.top, fill: getComputedStyle(form).backgroundColor, outline: getComputedStyle(form).borderTopColor, icon: iconBox.width, inputContained: inputBox.top >= box.top && inputBox.bottom <= box.bottom, iconContained: iconBox.top >= box.top && iconBox.bottom <= box.bottom };
		}), app).toEqual({ width: searchWidth, height: 20, top: 4.5, fill: "rgb(17, 20, 23)", outline: "rgb(61, 64, 67)", icon: 14, inputContained: true, iconContained: true });
		if (app !== "gothamChatApp") return;
		const form = page.locator(".gx-bar-chat .gx-bar-search");
		const input = page.getByRole("textbox", { name: "Search", exact: true });
		expect(await form.evaluate((element) => getComputedStyle(element).boxShadow)).toBe("rgb(48, 52, 56) 0px 1px 0px 0px");
		await input.focus();
		expect(await form.evaluate((element) => getComputedStyle(element).boxShadow)).toBe("rgba(76, 144, 240, 0.6) 0px 0px 0px 2px");
		await page.emulateMedia({ forcedColors: "active" });
		expect(await form.evaluate((element) => ({ shadow: getComputedStyle(element).boxShadow, outline: getComputedStyle(element).outlineStyle, width: getComputedStyle(element).outlineWidth }))).toEqual({ shadow: "none", outline: "solid", width: "2px" });
		await input.blur();
		expect(await form.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
	}, { width: 1604, height: 821 });
}
