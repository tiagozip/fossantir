import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";

const root = join(import.meta.dir, "../..");
const shell = '<html class="bp6-dark"><head><link rel="stylesheet" href="/core.css"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>';
const satellites = [
	{ id: 39084, name: "Coastal observer", type: "Earth imaging", country: "Civilian", launched: 2013, orbit: "SSO", perigee: 700, apogee: 710, period: 99, sensor: "MSI", resolution: 30, operator: "Civilian", e: ["2026-11-20T00:00:00Z", 14.57, 0.0005, 98, 40, 90, 10, 0.0001, 0, 0] },
	{ id: 40697, name: "Crop monitor", type: "Earth imaging", country: "Civilian", launched: 2015, orbit: "SSO", perigee: 786, apogee: 788, period: 100, sensor: "MSI", resolution: 10, operator: "Civilian", e: ["2026-11-20T00:00:00Z", 14.3, 0.0001, 98.6, 50, 80, 20, 0.0001, 0, 0] },
];
const worker = 'self.onmessage=(event)=>{const msg=event.data;if(msg.type==="load")postMessage({type:"loaded",count:msg.sats.length});if(msg.type==="passes"){const now=Date.now();postMessage({type:"passes",req:msg.req,passes:[{id:39084,start:now+600000,end:now+900000,peak:now+750000,elevation:62,distance:310},{id:40697,start:now+1800000,end:now+2100000,peak:now+1950000,elevation:41,distance:520}],total:2});}};';
let assets: Awaited<ReturnType<typeof Bun.build>>;
let browser: Browser;

beforeAll(async () => {
	assets = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!assets.success) throw new Error(assets.logs.map((entry) => entry.message).join("\n"));
	browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
}, 240_000);

afterAll(async () => browser?.close());

test("selected collection window row exposes its selection and follows the timeline bar", async () => {
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const page = await context.newPage();
	await context.route("**/*", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/workspace/satellites") return route.fulfill({ contentType: "text/html", body: shell });
		if (path === "/core.css") return route.fulfill({ path: join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		if (path === "/gotham/assets/satellites-worker.js") return route.fulfill({ contentType: "text/javascript", body: worker });
		if (path === "/gotham/api/satellites") return route.fulfill({ json: { count: satellites.length, refreshedAt: null, satellites } });
		const asset = assets.outputs.find((output) => output.path.endsWith(path.replace("app.", "main.")));
		if (asset) return route.fulfill({ contentType: asset.type, body: await asset.text() });
		return route.fulfill({ json: { data: [] } });
	});
	try {
		await page.goto("http://localhost/workspace/satellites");
		await page.getByRole("button", { name: "Pass planner" }).click();
		const planner = page.getByRole("complementary", { name: "Pass planner" });
		await planner.getByRole("spinbutton", { name: "Latitude", exact: true }).fill("45");
		await planner.getByRole("spinbutton", { name: "Longitude", exact: true }).fill("9");
		await planner.getByRole("button", { name: "Find imaging passes" }).click();
		const rows = planner.getByRole("menuitem");
		await rows.nth(1).waitFor();
		expect(await rows.count()).toBe(2);
		const list = planner.getByRole("menu", { name: "Collection windows" });
		expect(await list.count()).toBe(1);
		expect(await list.evaluate((element) => Array.from(element.children).every((child) => child.tagName === "LI"))).toBe(true);
		expect(await list.getByRole("status").textContent()).toBe("Next collection windows: 2");
		expect(await planner.locator(".gx-sat-passes-head").evaluate((element) => getComputedStyle(element).fontSize)).toBe("12px");
		expect(await planner.locator('[role="menuitem"][aria-current="true"]').count()).toBe(0);
		await rows.filter({ hasText: "Coastal observer" }).click();
		expect(await page.getByRole("region", { name: "Coastal observer" }).locator("h2").textContent()).toBe("Coastal observer");
		const current = planner.locator('[role="menuitem"][aria-current="true"]');
		expect(await current.count()).toBe(1);
		expect(await current.textContent()).toContain("Coastal observer");
		await page.getByRole("button", { name: /^Collection window for Crop monitor/ }).click();
		expect(await current.count()).toBe(1);
		expect(await current.textContent()).toContain("Crop monitor");
		expect(await page.getByRole("button", { name: /^Collection window for Crop monitor/ }).getAttribute("aria-pressed")).toBe("true");
		expect(await page.getByRole("button", { name: /^Collection window for Coastal observer/ }).getAttribute("aria-pressed")).toBe("false");
		const canvas = page.getByLabel("Satellite globe");
		const bounds = await canvas.boundingBox();
		if (!bounds) throw new Error("missing globe bounds");
		await page.mouse.click(bounds.x + bounds.width - 20, bounds.y + bounds.height - 20, { button: "right" });
		const menu = page.locator(".gx-sat-menu");
		await menu.waitFor();
		expect(await menu.getByRole("menuitem", { name: /simulation/ }).getAttribute("aria-keyshortcuts")).toBe("Space");
		expect(await menu.getByRole("menuitem", { name: /Go live/ }).getAttribute("aria-keyshortcuts")).toBe("L");
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		const windowButton = page.getByRole("button", { name: /^Change timeline window/ });
		const before = await windowButton.getAttribute("aria-label");
		const visible = (await windowButton.textContent())?.trim();
		expect(before).toBe(`Change timeline window, ${visible}`);
		await windowButton.click();
		expect(await windowButton.getAttribute("aria-label")).toBe(`Change timeline window, ${(await windowButton.textContent())?.trim()}`);
		expect(await windowButton.getAttribute("aria-label")).not.toBe(before);
		const transport = page.locator(".gx-sat-timeline");
		expect(await transport.getByRole("button", { name: /^(Play|Pause)$/ }).getAttribute("aria-keyshortcuts")).toBe("Space");
		expect(await transport.getByRole("button", { name: "Change speed", exact: true }).getAttribute("aria-keyshortcuts")).toBe("ArrowUp ArrowDown");
		expect(await transport.getByRole("button", { name: "Go Live", exact: true }).getAttribute("aria-keyshortcuts")).toBe("L");
	} finally {
		await context.close();
	}
});
