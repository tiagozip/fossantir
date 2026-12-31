import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

const root = join(import.meta.dir, "../..");
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
		if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
		if (path.endsWith("/prefs")) return Response.json({ stars: [] });
		if (path === "/gotham/api/live/sources") return Response.json({ data: Array.from({ length: 9 }, (_, i) => ({ id: `eo-${i}`, name: `Earth observation feed ${i + 1}`, kind: "geojson", builtin: false, refreshSeconds: 300, icon: "satellite", color: "#4c90f0" })) });
		if (path === "/gotham/api/satellites") return Response.json({ count: 0, refreshedAt: null, satellites: [] });
		if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
}, 240_000);

afterAll(() => server?.stop(true));

async function frame(width: number, height: number, check: (page: Page) => Promise<void>) {
	const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
	try {
		const page = await browser.newPage({ viewport: { width, height } });
		await page.route("https://**/*", (route) => route.abort());
		await page.addInitScript(() => {
			window.Worker = class { postMessage() {} terminate() {} } as unknown as typeof Worker;
		});
		await page.goto(`${server.url}workspace/satellites`);
		await check(page);
	} finally {
		await browser.close();
	}
}

for (const [width, height] of [[320, 480], [320, 240], [1280, 240], [854, 480], [1920, 1080]]) {
	test(`satellite inline parameters stay inside the sidebar at ${width}x${height}`, () => frame(width, height, async (page) => {
		const inline = page.getByRole("button", { name: "Open Simulation Parameters", exact: true });
		await inline.scrollIntoViewIfNeeded();
		const bounds = await page.locator(".gx-sat-panel").evaluate((panel) => {
			const rect = panel.getBoundingClientRect();
			const header = panel.querySelector(".gx-sat-head");
			const action = panel.querySelector(".gx-sat-params");
			if (!header || !action) throw new Error("Missing satellite panel chrome");
			const button = action.getBoundingClientRect();
			return {
				headerHeight: header.getBoundingClientRect().height,
				contained: button.right <= rect.right && button.top >= rect.top && button.bottom <= rect.bottom,
				contentsContained: [...action.children].every((child) => {
					const childRect = child.getBoundingClientRect();
					return childRect.left >= button.left && childRect.right <= button.right;
				}),
				panelWidth: rect.width,
			};
		});
		expect(bounds.headerHeight).toBe(48);
		expect(bounds.contained).toBe(true);
		expect(bounds.contentsContained).toBe(true);
		if (width >= 854) expect(bounds.panelWidth).toBe(360);
		await inline.click();
		const opened = page.getByRole("dialog", { name: "Simulation parameters" });
		await opened.waitFor();
		await opened.getByRole("button", { name: "Close", exact: true }).click();
		await opened.waitFor({ state: "hidden" });
	}), 60_000);
}

test("satellite panel headers keep their close button reachable at 256px", () => frame(256, 768, async (page) => {
	for (const name of ["Sensor capabilities", "Pass planner", "Layers"]) {
		if (name !== "Sensor capabilities") await page.getByRole("navigation", { name: "Satellite panels" }).getByRole("button", { name, exact: true }).click();
		const panel = page.getByRole("complementary", { name });
		const close = panel.getByRole("button", { name: "Close panel" });
		const bounds = await close.evaluate((button) => {
			const rect = button.getBoundingClientRect();
			const panel = button.closest(".gx-sat-panel")?.getBoundingClientRect();
			if (!panel) throw new Error("Missing satellite panel");
			return { left: rect.left, right: rect.right, panelLeft: panel.left, panelRight: panel.right };
		});
		expect(bounds.left).toBeGreaterThanOrEqual(bounds.panelLeft);
		expect(bounds.right).toBeLessThanOrEqual(bounds.panelRight);
		await close.click();
		await panel.waitFor({ state: "hidden" });
	}
}), 60_000);

test("satellite pass planner field pairs keep usable inputs at 256px", () => frame(256, 768, async (page) => {
	await page.getByRole("navigation", { name: "Satellite panels" }).getByRole("button", { name: "Pass planner", exact: true }).click();
	const panel = page.getByRole("complementary", { name: "Pass planner" });
	await panel.locator(".gx-sat-pair").first().waitFor();
	const pairs = await panel.locator(".gx-sat-pair").evaluateAll((elements) => elements.map((pair) => ({
		overflow: pair.scrollWidth - pair.clientWidth,
		inputs: [...pair.querySelectorAll("input")].map((input) => input.getBoundingClientRect().width),
	})));
	expect(pairs.length).toBeGreaterThanOrEqual(2);
	for (const pair of pairs) {
		expect(pair.overflow).toBeLessThanOrEqual(0);
		for (const width of pair.inputs) expect(width).toBeGreaterThanOrEqual(40);
	}
	const latitude = panel.getByRole("spinbutton", { name: "Latitude" });
	await latitude.fill("-45.5");
	expect(await latitude.inputValue()).toBe("-45.5");
}), 60_000);

test("satellite short catalog scroll exposes the catalog status at 320x240", () => frame(320, 240, async (page) => {
	const status = page.getByText("No satellites in the catalog.", { exact: true });
	await status.waitFor();
	const state = await status.evaluate((element) => {
		element.scrollIntoView({ block: "center" });
		const panel = element.closest(".gx-sat-panel")?.getBoundingClientRect();
		const scroll = element.closest(".gx-sat-scroll");
		const rect = element.getBoundingClientRect();
		if (!panel || !scroll) throw new Error("Missing satellite catalog panel");
		const sr = scroll.getBoundingClientRect();
		const hit = document.elementFromPoint(rect.left + 4, rect.top + rect.height / 2);
		return {
			scrollContentHeight: sr.height - Number.parseFloat(getComputedStyle(scroll).paddingTop) - Number.parseFloat(getComputedStyle(scroll).paddingBottom),
			inPanel: rect.top >= panel.top && rect.bottom <= panel.bottom,
			hit: hit === element,
		};
	});
	expect(state.scrollContentHeight).toBeGreaterThanOrEqual(20);
	expect(state.inPanel).toBe(true);
	expect(state.hit).toBe(true);
}), 60_000);

test("satellite short form panels expose controls at 320x200", () => frame(320, 200, async (page) => {
	for (const [panelLabel, controlName] of [["Pass planner", "Pick a point on the globe"], ["Layers", "Add layer"]] as const) {
		await page.getByRole("button", { name: panelLabel, exact: true }).click();
		const control = page.locator(".gx-sat-panel").getByRole("button", { name: controlName, exact: true });
		await control.waitFor();
		const state = await control.evaluate((element) => {
			element.scrollIntoView({ block: "center" });
			const panel = element.closest(".gx-sat-panel")?.getBoundingClientRect();
			const scroll = element.closest(".gx-sat-scroll");
			const rect = element.getBoundingClientRect();
			if (!panel || !scroll) throw new Error("Missing satellite form panel");
			const sr = scroll.getBoundingClientRect();
			const hit = document.elementFromPoint(rect.left + 8, rect.top + rect.height / 2);
			return {
				scrollContentHeight: sr.height - Number.parseFloat(getComputedStyle(scroll).paddingTop) - Number.parseFloat(getComputedStyle(scroll).paddingBottom),
				inPanel: rect.top >= panel.top && rect.bottom <= panel.bottom,
				hit: !!hit && (hit === element || element.contains(hit)),
			};
		});
		expect(state.scrollContentHeight).toBeGreaterThanOrEqual(20);
		expect(state.inPanel).toBe(true);
		expect(state.hit).toBe(true);
	}
}), 60_000);

test("satellite rail scrolls without shrinking controls at 320x180", () => frame(320, 180, async (page) => {
	await page.locator(".gx-sat-rail").waitFor();
	const rail = await page.locator(".gx-sat-rail").evaluate((element) => ({
		scrolls: element.scrollHeight > element.clientHeight && getComputedStyle(element).overflowY === "auto",
		heights: [...element.querySelectorAll("button")].map((button) => button.getBoundingClientRect().height),
	}));
	expect(rail.scrolls).toBe(true);
	expect(rail.heights.every((h) => h === 34)).toBe(true);
}), 60_000);

for (const [width, height] of [[320, 180], [320, 480], [480, 320], [854, 480], [1920, 1080]]) {
	test(`satellite parameters keep footer actions in view at ${width}x${height}`, () => frame(width, height, async (page) => {
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Simulation parameters" });
		await dialog.waitFor();
		const bounds = await dialog.evaluate(async (element) => {
			await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
			const rect = element.getBoundingClientRect();
			const footer = element.querySelector(".bp6-dialog-footer");
			const body = element.querySelector(".bp6-dialog-body");
			if (!footer || !body) throw new Error("Missing dialog frame");
			return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, footer: footer.getBoundingClientRect().bottom, scrolls: getComputedStyle(body).overflowY === "auto" };
		});
		expect(bounds.left).toBeGreaterThanOrEqual(0);
		expect(bounds.right).toBeLessThanOrEqual(width);
		expect(bounds.top).toBeGreaterThanOrEqual(0);
		expect(bounds.bottom).toBeLessThanOrEqual(height);
		expect(bounds.footer).toBeLessThanOrEqual(height);
		expect(bounds.scrolls).toBe(true);
		const reset = dialog.getByRole("button", { name: "Reset filters", exact: true });
		expect(await reset.isDisabled()).toBe(true);
		expect(await reset.evaluate((element, limit) => {
			const rect = element.getBoundingClientRect();
			return rect.top >= 0 && rect.bottom <= limit.height && rect.right <= limit.width;
		}, { width, height })).toBe(true);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
	}), 60_000);
}

for (const [width, height, fromPanel] of [[480, 320, false], [320, 480, true], [256, 192, false]] as const) {
	test(`satellite layer menu and source dialog fit at ${width}x${height}`, () => frame(width, height, async (page) => {
		if (fromPanel) await page.getByRole("button", { name: "Layers", exact: true }).click();
		const owner = page.locator(fromPanel ? ".gx-sat-panel" : ".gx-sat-tools");
		await owner.getByRole("button", { name: "Add layer", exact: true }).click();
		const menu = page.locator(".gx-sat-add-menu");
		await menu.waitFor();
		await menu.evaluate(async (element) => {
			const popover = element.closest(".bp6-popover") ?? element;
			await Promise.allSettled(popover.getAnimations({ subtree: true }).map((animation) => animation.finished));
		});
		const bounds = await menu.evaluate((element) => {
			const rect = element.getBoundingClientRect();
			return { top: rect.top, bottom: rect.bottom, scrolls: element.scrollHeight > element.clientHeight && getComputedStyle(element).overflowY === "auto" };
		});
		expect(bounds.top).toBeGreaterThanOrEqual(0);
		expect(bounds.bottom).toBeLessThanOrEqual(height);
		if (height === 320) expect(bounds.scrolls).toBe(true);
		const addCustom = page.getByRole("menuitem", { name: "Add a custom source…", exact: true });
		await addCustom.scrollIntoViewIfNeeded();
		await addCustom.click();
		const dialog = page.getByRole("dialog", { name: "Add a live source" });
		await dialog.waitFor();
		await dialog.evaluate(async (element) => {
			await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
		});
		const box = await dialog.boundingBox();
		if (!box) throw new Error("Missing live source dialog bounds");
		expect(box.y + box.height).toBeLessThanOrEqual(height);
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(width);
		const footer = await dialog.getByRole("button", { name: "Add source", exact: true }).boundingBox();
		if (!footer) throw new Error("Missing live source footer bounds");
		expect(footer.y + footer.height).toBeLessThanOrEqual(height);
		await dialog.getByRole("button", { name: "Close", exact: true }).click();
		await dialog.waitFor({ state: "hidden" });
	}), 60_000);
}

test("satellite globe toolbar stays above the timeline at 480x180", () => frame(480, 180, async (page) => {
	const add = page.locator(".gx-sat-tools").getByRole("button", { name: "Add layer", exact: true });
	await add.waitFor();
	const geometry = await add.evaluate((button) => {
		const stage = button.closest(".gx-sat-stage")?.getBoundingClientRect();
		if (!stage) throw new Error("Missing satellite stage");
		const rect = button.getBoundingClientRect();
		return { top: rect.top, bottom: rect.bottom, stageTop: stage.top, stageBottom: stage.bottom };
	});
	expect(geometry.top).toBeGreaterThanOrEqual(geometry.stageTop);
	expect(geometry.bottom).toBeLessThanOrEqual(geometry.stageBottom);
	await add.click();
	await page.locator(".gx-sat-add-menu").waitFor();
}), 60_000);

test("satellite globe context menu fits at 480x180", () => frame(480, 180, async (page) => {
	await page.locator(".gx-sat-canvas").click({ button: "right", position: { x: 20, y: 20 } });
	const menu = page.locator(".gx-sat-menu");
	await menu.waitFor();
	await menu.evaluate(async (element) => {
		const popover = element.closest(".bp6-popover") ?? element;
		await Promise.allSettled(popover.getAnimations({ subtree: true }).map((animation) => animation.finished));
	});
	const bounds = await menu.evaluate((element) => {
		const rect = element.getBoundingClientRect();
		return { top: rect.top, bottom: rect.bottom, overflowY: getComputedStyle(element).overflowY };
	});
	expect(bounds.top).toBeGreaterThanOrEqual(0);
	expect(bounds.bottom).toBeLessThanOrEqual(180);
	expect(bounds.overflowY).toBe("auto");
}), 60_000);
