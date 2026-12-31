import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");
const shell =
	'<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/core.css"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>';

const elements = (meanMotion: number) => ["2026-11-20T00:00:00.000000", meanMotion, 0.0005, 98.2, 40, 90, 10, 0.0001, 0, 0];

const catalog = {
	refreshedAt: "2026-11-20T00:00:00.000Z",
	count: 7,
	satellites: [
		...["Japan", "India", "Brazil", "Canada", "France"].map((country, i) => ({ id: 50000 + i, name: `EO ${i + 1}`, type: "Earth imaging", country, launched: 2018, orbit: "SSO", perigee: 600, apogee: 610, period: 97, sensor: "Optical", resolution: 3, operator: country, e: elements(14.9) })),
		{ id: 39084, name: "LANDSAT 8", type: "Earth imaging", country: "United States", launched: 2013, orbit: "SSO", perigee: 700, apogee: 710, period: 99, sensor: "MSI", resolution: 30, operator: "USGS", e: elements(14.57) },
		{ id: 46292, name: "SENTINEL-1", type: "Earth imaging", country: "European Space Agency", launched: 2014, orbit: "SSO", perigee: 690, apogee: 695, period: 99, sensor: "SAR", resolution: 5, operator: "ESA", e: elements(14.59) },
	],
};

const passWorker = 'self.onmessage=(event)=>{const msg=event.data;if(msg.type==="load"){postMessage({type:"loaded",count:msg.sats.length});return;}if(msg.type==="passes"){const now=Date.now();postMessage({type:"passes",req:msg.req,passes:[{id:39084,start:now+600000,end:now+900000,peak:now+750000,elevation:62,distance:310},{id:46292,start:now+1800000,end:now+2100000,peak:now+1950000,elevation:48,distance:420}],total:2});}};';

const twinWorker = 'self.onmessage=(event)=>{const msg=event.data;if(msg.type==="load"){postMessage({type:"loaded",count:msg.sats.length});return;}if(msg.type==="passes"){const now=Date.now();postMessage({type:"passes",req:msg.req,passes:[{id:39084,start:now+600000,end:now+900000,peak:now+750000,elevation:62,distance:310},{id:39084,start:now+5400000,end:now+5700000,peak:now+5550000,elevation:41,distance:520}],total:2});}};';

const silentWorker = 'self.onmessage=(event)=>{const msg=event.data;if(msg.type==="passes"){const now=Date.now();postMessage({type:"passes",req:msg.req,passes:[{id:39084,start:now+600000,end:now+900000,peak:now+750000,elevation:62,distance:310}],total:1});}};';

const worker = 'let fail=true;self.onmessage=(event)=>{const msg=event.data;if(msg.type==="load"){postMessage({type:"loaded",count:msg.sats.length});return;}if(msg.type==="passes"){if(fail){fail=false;postMessage({type:"passes-error",req:msg.req});}else{postMessage({type:"passes",req:msg.req,passes:[],total:0});}}};';

let browser: import("playwright").Browser;
let assets: Awaited<ReturnType<typeof Bun.build>>;

beforeAll(async () => {
	assets = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(assets.success).toBe(true);
	browser = await chromium.launch();
}, 240_000);

afterAll(() => browser?.close());

let failCatalog = 0;
let created = 0;
let holdSave: Promise<void> | undefined;
const writes: string[] = [];

const openApp = async (script: string, layer = false, catalogResponse: { refreshedAt: string | null; count: number; satellites: (Omit<(typeof catalog.satellites)[number], "launched"> & { launched?: number })[] } = catalog) => {
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const page = await context.newPage();
	await context.route("**/*", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/workspace/satellites") return route.fulfill({ contentType: "text/html", body: shell });
		if (path === "/core.css") return route.fulfill({ path: join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		if (path === "/gotham/assets/satellites-worker.js") return route.fulfill({ contentType: "text/javascript", body: script });
		if (path === "/gotham/api/satellites") {
			if (failCatalog > 0) {
				failCatalog--;
				return route.fulfill({ status: 503, json: {} });
			}
			return route.fulfill({ json: catalogResponse });
		}
		if (path === "/gotham/api/live/sources") return route.fulfill({ json: { data: layer ? [{ id: "buoys", name: "Coastal buoys", kind: "geojson", refreshSeconds: 60, color: "#72CA9B", icon: "layer", builtin: true }] : [] } });
		if (path === "/gotham/api/v1/simulations" && route.request().method() === "POST") {
			if (holdSave) await holdSave;
			const id = `ri.gotham-artifact.0-0.satellite-simulation.sim-${++created}`;
			writes.push(`POST ${id}`);
			return route.fulfill({ json: { id, title: "Civilian imaging", createdAt: "2026-11-30T10:00:00Z", updatedAt: "2026-11-30T10:00:00Z" } });
		}
		if (path.startsWith("/gotham/api/v1/simulations/") && route.request().method() === "PUT") {
			writes.push(`PUT ${decodeURIComponent(path.split("/").pop() ?? "")}`);
			return route.fulfill({ json: { id: decodeURIComponent(path.split("/").pop() ?? ""), title: "Civilian imaging" } });
		}
		if (path.startsWith("/gotham/api/v1/simulations/") && route.request().method() === "GET") return route.fulfill({ json: { id: decodeURIComponent(path.split("/").pop() ?? ""), title: "Civilian imaging" } });
		if (path === "/gotham/api/live/sources/buoys/data") return route.fulfill({ json: { id: "buoys", kind: "geojson", fetchedAt: new Date().toISOString(), features: [{ id: "buoy-1", name: "Buoy 14", geometry: { type: "Point", coordinates: [-30, 20] }, props: {}, source: "buoys" }] } });
		if (path === "/gotham/api/v1/sources" && route.request().method() === "POST") return route.fulfill({ json: { id: "coast", createdAt: "2026-11-30T10:00:00Z", updatedAt: "2026-11-30T10:00:00Z" } });
		if (path === "/gotham/api/v1/sources") return route.fulfill({ json: { data: [] } });
		if (path.startsWith("https://server.arcgisonline.com")) return route.abort();
		const asset = assets.outputs.find((o) => o.path.endsWith(path.replace("app.", "main.")));
		if (asset) return route.fulfill({ contentType: asset.type, body: await asset.text() });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto("http://localhost/workspace/satellites");
	await page.locator('aside[aria-label="Sensor capabilities"]').waitFor();
	return page;
};

const plan = async (page: import("playwright").Page) => {
	await page.getByRole("button", { name: "Pass planner" }).click();
	const planner = page.locator('aside[aria-label="Pass planner"]');
	await planner.waitFor();
	await planner.getByRole("spinbutton", { name: "Latitude", exact: true }).fill("45");
	await planner.getByRole("spinbutton", { name: "Longitude", exact: true }).fill("9");
	return planner;
};

test("planner reports a failed pass computation and recovers by keyboard", async () => {
	const page = await openApp(worker);
	try {
		const planner = await plan(page);
		const find = planner.getByRole("button", { name: "Find imaging passes" });
		await find.focus();
		await find.press("Enter");
		await planner.getByRole("alert").waitFor();
		expect(await planner.getByRole("alert").textContent()).toBe("Could not compute collection windows.");
		expect(await planner.locator(".gx-sat-passes").count()).toBe(0);
		const retry = planner.getByRole("button", { name: "Retry finding passes" });
		expect(await retry.count()).toBe(1);
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		await retry.press("Enter");
		await planner.locator(".gx-sat-passes-head").waitFor();
		expect(await planner.getByRole("alert").count()).toBe(0);
		expect(await planner.getByText("No collection windows in this window").count()).toBe(1);
		expect(await planner.getByRole("button", { name: "Find imaging passes" }).count()).toBe(1);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("catalog without known launch years does not show a launch range", async () => {
	const page = await openApp(passWorker, false, {
		...catalog,
		satellites: catalog.satellites.map((sat) => ({ ...sat, launched: undefined })),
	});
	try {
		const panel = page.getByRole("complementary", { name: "Sensor capabilities" });
		await panel.getByText("7 Total Satellites").waitFor();
		expect(await panel.getByRole("slider").count()).toBe(0);
		expect(await panel.getByRole("heading", { name: "Launched" }).count()).toBe(0);
		expect(await panel.getByRole("heading", { name: "Orbit" }).count()).toBe(1);
	} finally {
		await page.context().close();
	}
});

test("selected facets remain ahead of the collapsed row cutoff", async () => {
	const sensors = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"];
	const manySensors = {
		refreshedAt: null,
		count: sensors.length,
		satellites: sensors.map((sensor, index) => ({
			id: 60000 + index,
			name: `Observer ${sensor}`,
			type: "Earth imaging",
			country: index === 0 ? "X" : "Y",
			launched: 2020,
			orbit: "SSO",
			perigee: 600,
			apogee: 610,
			period: 97,
			sensor,
			resolution: 5,
			operator: "Civilian",
			e: elements(14.9),
		})),
	};
	const page = await openApp(passWorker, false, manySensors);
	try {
		const panel = page.locator('aside[aria-label="Sensor capabilities"]');
		const row = (text: string) => panel.locator(".gx-sat-row").filter({ hasText: text });
		await row("Alpha").click();
		await row("Bravo").click();
		const showMore = panel.getByRole("button", { name: "Show more" });
		await showMore.click();
		await row("Foxtrot").click();
		await panel.getByRole("button", { name: "Show less" }).click();
		await panel.getByRole("button", { name: /^Y \d$/ }).click();
		expect(await row("Alpha").getAttribute("aria-pressed")).toBe("true");
		expect(await row("Alpha").locator(".gx-sat-count").textContent()).toBe("0");
		expect(await showMore.getAttribute("aria-expanded")).toBe("false");
		expect(await row("Foxtrot").getAttribute("aria-pressed")).toBe("true");
		await row("Foxtrot").focus();
		await row("Foxtrot").press("Enter");
		await row("Foxtrot").waitFor({ state: "detached" });
		expect(await panel.getByRole("button", { name: "Search Sensor Type" }).evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await panel.getByRole("slider").count()).toBe(0);
		expect(await panel.locator(".gx-sat-years span").allTextContents()).toEqual(["2020"]);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("a selected facet stays listed with a zero count when another filter excludes it", async () => {
	const page = await openApp(passWorker);
	try {
		const panel = page.locator('aside[aria-label="Sensor capabilities"]');
		const row = (text: string) => panel.locator(".gx-sat-row").filter({ hasText: text });
		await row("Optical").focus();
		await row("Optical").press("Enter");
		await row("Optical").press("Enter");
		expect(await row("Optical").getAttribute("aria-pressed")).toBe("false");
		expect(await row("Optical").evaluate((element) => document.activeElement === element)).toBe(true);
		await row("SAR").click();
		await row("MSI").click();
		expect(await panel.getByText("2 Total Satellites").count()).toBe(1);
		await row("United States").click();
		await panel.getByText("1 Total Satellites").waitFor();
		expect(await row("SAR").count()).toBe(1);
		expect(await row("SAR").getAttribute("aria-pressed")).toBe("true");
		expect(await row("SAR").locator(".gx-sat-count").textContent()).toBe("0");
		expect(await row("SAR").locator(".gx-sat-bar > span").evaluate((element) => element.getBoundingClientRect().width)).toBe(0);
		expect(await row("MSI").locator(".gx-sat-bar > span").evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(0);
		await row("SAR").focus();
		await row("SAR").press("Enter");
		await row("SAR").waitFor({ state: "detached" });
		expect(await panel.getByRole("button", { name: "Search Sensor Type" }).evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await row("MSI").getAttribute("aria-pressed")).toBe("true");
		expect(await panel.getByText("1 Total Satellites").count()).toBe(1);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("closing the custom source dialog returns focus to the Add layer button", async () => {
	const page = await openApp(passWorker);
	try {
		const trigger = page.locator(".gx-sat-tools").getByRole("button", { name: "Add layer" });
		await trigger.focus();
		await trigger.press("Enter");
		await page.getByRole("menuitem", { name: "Add a custom source…" }).press("Enter");
		const dialog = page.getByRole("dialog", { name: "Add a live source" });
		await dialog.waitFor();
		await dialog.getByRole("textbox", { name: "Name" }).waitFor();
		await page.waitForFunction(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
		const blue = dialog.getByRole("button", { name: "#4C90F0", exact: true });
		const green = dialog.getByRole("button", { name: "#32A467", exact: true });
		expect(await blue.getAttribute("aria-pressed")).toBe("true");
		expect(await green.getAttribute("aria-pressed")).toBe("false");
		await green.focus();
		await green.press("Enter");
		expect(await green.getAttribute("aria-pressed")).toBe("true");
		expect(await blue.getAttribute("aria-pressed")).toBe("false");
		expect(await dialog.getByRole("button", { pressed: true }).count()).toBe(1);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement !== document.body);
		expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("selecting one collection window does not mark the satellite's other windows", async () => {
	const page = await openApp(twinWorker);
	try {
		const planner = await plan(page);
		await planner.getByRole("button", { name: "Find imaging passes" }).click();
		const rows = planner.locator(".gx-sat-pass");
		await rows.nth(1).waitFor();
		const bars = page.locator(".gx-sat-tl-pass");
		await bars.first().waitFor();
		await bars.first().click();
		expect(await bars.first().getAttribute("aria-pressed")).toBe("true");
		expect(await page.locator('.gx-sat-tl-pass[aria-pressed="true"]').count()).toBe(1);
		expect(await planner.locator(".gx-sat-pass.bp6-active").count()).toBe(1);
		await rows.nth(1).click();
		expect(await planner.locator(".gx-sat-pass.bp6-active").count()).toBe(1);
		expect(await rows.nth(1).evaluate((element) => element.classList.contains("bp6-active"))).toBe(true);
		expect(await rows.first().evaluate((element) => element.classList.contains("bp6-active"))).toBe(false);
		expect(await page.locator(".gx-sat-card").count()).toBe(1);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("a satellite without a known position shows a pending altitude", async () => {
	const page = await openApp(silentWorker);
	try {
		const planner = await plan(page);
		await planner.getByRole("button", { name: "Find imaging passes" }).click();
		await planner.locator(".gx-sat-pass").first().click();
		const card = page.locator(".gx-sat-card");
		await card.waitFor();
		await page.waitForTimeout(600);
		const altitude = card.locator("dt", { hasText: "Altitude" }).locator("xpath=following-sibling::dd[1]");
		expect(await altitude.textContent()).toBe("…");
		expect(await card.locator("dt", { hasText: "Over" }).count()).toBe(0);
		expect(await card.textContent()).not.toContain("NaN");
	} finally {
		await page.context().close();
	}
}, 240_000);

test("the simulation time field ignores an out-of-range date", async () => {
	const page = await openApp(passWorker);
	try {
		await page.getByRole("button", { name: "Pause", exact: true }).click();
		const before = await page.locator(".gx-sat-tl-time").textContent();
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).last().click();
		const dialog = page.getByRole("dialog", { name: "Simulation parameters" });
		await dialog.waitFor();
		const field = dialog.getByRole("textbox", { name: "Simulation time (UTC)" });
		await field.fill("1900-01-01T00:00");
		await page.waitForTimeout(400);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		expect(await page.locator(".gx-sat-tl-time").textContent()).toBe(before);
		expect(await page.locator(".gx-sat-tl-time").textContent()).not.toContain("1900");
	} finally {
		await page.context().close();
	}
}, 240_000);

test("a surface object with no properties says so in its card", async () => {
	const page = await openApp(passWorker, true);
	try {
		await page.locator(".gx-sat-tools").getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("option", { name: "Coastal buoys" }).click();
		await page.keyboard.press("Escape");
		const canvas = page.getByLabel("Satellite globe");
		const bounds = await canvas.boundingBox();
		if (!bounds) throw new Error("missing globe bounds");
		await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
		const card = page.locator(".gx-sat-card").filter({ hasText: "Buoy 14" });
		await card.waitFor();
		expect(await card.getByText("This object has no properties.").count()).toBe(1);
		expect(await card.locator(".gx-sat-kv").count()).toBe(0);
		expect(await card.locator("dt", { hasText: "Source" }).count()).toBe(1);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("escape returns focus to pick a point after a miss outside the globe", async () => {
	const page = await openApp(passWorker);
	try {
		const planner = await plan(page);
		const pick = planner.getByRole("button", { name: "Pick another point" });
		await pick.focus();
		await pick.press("Enter");
		const picking = planner.getByRole("button", { name: "Click a point on the globe" });
		await picking.waitFor();
		const canvas = page.getByLabel("Satellite globe");
		const bounds = await canvas.boundingBox();
		if (!bounds) throw new Error("missing globe bounds");
		await page.mouse.click(bounds.x + 2, bounds.y + 2);
		await page.waitForTimeout(200);
		await page.keyboard.press("Escape");
		await planner.getByRole("button", { name: "Pick another point" }).waitFor();
		await page.waitForFunction(() => document.activeElement !== document.body);
		expect(await planner.getByRole("button", { name: "Pick another point" }).evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("reset filters is disabled with nothing to reset and layers notes when empty", async () => {
	const page = await openApp(passWorker, true);
	try {
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).first().click();
		const dialog = page.getByRole("dialog", { name: "Simulation parameters" });
		await dialog.waitFor();
		const reset = dialog.getByRole("button", { name: "Reset filters" });
		expect(await reset.isDisabled()).toBe(true);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		const capabilities = page.locator('aside[aria-label="Sensor capabilities"]');
		await capabilities.locator(".gx-sat-row").filter({ hasText: "SAR" }).click();
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).first().click();
		await dialog.waitFor();
		expect(await reset.isDisabled()).toBe(false);
		await reset.click();
		await page.waitForFunction(() => document.querySelector('.gx-sat-panel[aria-label="Sensor capabilities"] .gx-sat-row.gx-on') === null);
		expect(await reset.isDisabled()).toBe(true);
		await dialog.getByRole("button", { name: "Close" }).click();
		await dialog.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Layers" }).click();
		const layers = page.locator('aside[aria-label="Layers"]');
		await layers.getByText("No additional layers.").waitFor();
		await layers.getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("option", { name: "Coastal buoys" }).click();
		await page.keyboard.press("Escape");
		await layers.locator(".gx-sat-layer").waitFor();
		expect(await layers.getByText("No additional layers.").count()).toBe(0);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("resizing the window closes an open globe context menu", async () => {
	const page = await openApp(passWorker);
	try {
		const canvas = page.getByLabel("Satellite globe");
		const bounds = await canvas.boundingBox();
		if (!bounds) throw new Error("missing globe bounds");
		await page.mouse.click(bounds.x + bounds.width - 20, bounds.y + bounds.height - 20, { button: "right" });
		const menu = page.locator(".gx-sat-menu");
		await menu.waitFor();
		await page.setViewportSize({ width: 1024, height: 640 });
		await menu.waitFor({ state: "hidden" });
		expect(await menu.count()).toBe(0);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("point size is clamped and tabbing out of the globe menu closes it", async () => {
	const page = await openApp(passWorker);
	try {
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).first().click();
		const dialog = page.getByRole("dialog", { name: "Simulation parameters" });
		await dialog.waitFor();
		const size = dialog.getByRole("spinbutton", { name: "Point size" });
		await size.fill("20");
		await size.blur();
		expect(await size.inputValue()).toBe("10");
		await size.fill("0.5");
		await size.blur();
		expect(await size.inputValue()).toBe("1");
		await size.fill("");
		await size.blur();
		expect(await size.inputValue()).toBe("1");
		await size.focus();
		await size.fill("");
		await page.keyboard.type("5.5");
		expect(await size.inputValue()).toBe("5.5");
		await size.blur();
		expect(await size.inputValue()).toBe("5.5");
		await dialog.getByRole("button", { name: "Close" }).click();
		await dialog.waitFor({ state: "hidden" });
		const canvas = page.getByLabel("Satellite globe");
		const bounds = await canvas.boundingBox();
		if (!bounds) throw new Error("missing globe bounds");
		await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { button: "right" });
		const menu = page.locator(".gx-sat-menu");
		await menu.waitFor();
		const items = await menu.locator(".bp6-menu-item:not(.bp6-disabled)").count();
		await menu.locator(".bp6-menu-item:not(.bp6-disabled)").first().focus();
		for (let i = 0; i < items + 2; i++) await page.keyboard.press("Tab");
		await menu.waitFor({ state: "hidden" });
		expect(await menu.count()).toBe(0);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("browser back from a saved simulation detaches it so the next save creates a new file", async () => {
	const page = await openApp(passWorker);
	try {
		created = 0;
		writes.length = 0;
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).first().click();
		const dialog = page.getByRole("dialog", { name: "Simulation parameters" });
		await dialog.getByRole("button", { name: "Save as file" }).click();
		await dialog.waitFor({ state: "hidden" });
		await page.waitForFunction(() => new URLSearchParams(location.search).get("simulation")?.endsWith("sim-1"));
		expect(writes).toEqual(["POST ri.gotham-artifact.0-0.satellite-simulation.sim-1"]);
		await page.evaluate(() => {
			const url = location.href;
			history.replaceState(history.state, "", location.pathname);
			history.pushState(history.state, "", url);
		});
		await page.goBack();
		await page.waitForFunction(() => !new URLSearchParams(location.search).get("simulation"));
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).first().click();
		await dialog.waitFor();
		expect(await dialog.getByRole("button", { name: "Save as file" }).count()).toBe(1);
		await dialog.getByRole("button", { name: "Save as file" }).click();
		await dialog.waitFor({ state: "hidden" });
		expect(writes).toEqual(["POST ri.gotham-artifact.0-0.satellite-simulation.sim-1", "POST ri.gotham-artifact.0-0.satellite-simulation.sim-2"]);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("a pending save keeps its button name and announces saving", async () => {
	let release = () => {};
	holdSave = new Promise((resolve) => {
		release = resolve;
	});
	const page = await openApp(passWorker);
	try {
		await page.getByRole("button", { name: "Simulation parameters", exact: true }).first().click();
		const dialog = page.getByRole("dialog", { name: "Simulation parameters" });
		await dialog.waitFor();
		const save = dialog.getByRole("button", { name: "Save as file" });
		await save.click();
		await page.waitForFunction(() => document.querySelector(".bp6-dialog .bp6-spinner"));
		expect(await dialog.getByRole("button", { name: "Save as file" }).count()).toBe(1);
		expect(await dialog.locator(".bp6-dialog-body").getAttribute("aria-busy")).toBe("true");
		expect(await dialog.getByText("Saving the simulation…").count()).toBe(1);
	} finally {
		release();
		holdSave = undefined;
		await page.context().close();
	}
}, 240_000);

test("a successful catalog retry and source add keep focus inside the app", async () => {
	failCatalog = 1;
	const page = await openApp(worker, true);
	try {
		const panel = page.locator('aside[aria-label="Sensor capabilities"]');
		await panel.getByRole("alert").waitFor();
		const retry = panel.getByRole("button", { name: "Retry", exact: true });
		await retry.focus();
		await retry.press("Enter");
		await panel.getByText("Total Satellites").waitFor();
		await page.waitForFunction(() => document.activeElement !== document.body);
		expect(await panel.locator(".gx-sat-total").evaluate((element) => document.activeElement === element)).toBe(true);
		const trigger = page.locator(".gx-sat-tools").getByRole("button", { name: "Add layer" });
		await trigger.click();
		await page.getByRole("menuitem", { name: "Add a custom source…" }).click();
		const sourceDialog = page.getByRole("dialog", { name: "Add a live source" });
		await sourceDialog.waitFor();
		await sourceDialog.getByRole("textbox", { name: "Name" }).fill("Coastal observations");
		await sourceDialog.getByRole("textbox", { name: "URL", exact: true }).fill("https://example.test/coast.geojson");
		const add = sourceDialog.getByRole("button", { name: "Add source", exact: true });
		await add.focus();
		await add.press("Enter");
		await sourceDialog.waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement !== document.body);
		expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("the custom source dialog keeps focus after the menu finishes closing", async () => {
	const page = await openApp(passWorker, true);
	try {
		const trigger = page.locator(".gx-sat-tools").getByRole("button", { name: "Add layer" });
		await trigger.focus();
		await trigger.press("Enter");
		const item = page.getByRole("menuitem", { name: "Add a custom source…" });
		await item.waitFor();
		await item.focus();
		await item.press("Enter");
		const sourceDialog = page.getByRole("dialog", { name: "Add a live source" });
		await sourceDialog.waitFor();
		await page.locator(".gx-sat-add-menu").waitFor({ state: "detached" });
		await page.waitForTimeout(600);
		expect(await sourceDialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
		expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(false);
		expect(await sourceDialog.getByRole("textbox", { name: "Name" }).evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await page.context().close();
	}
}, 240_000);

test("timeline collection windows expose a hover title and a selected state", async () => {
	const page = await openApp(passWorker);
	try {
		const planner = await plan(page);
		const pick = planner.getByRole("button", { name: "Pick another point" });
		expect(await pick.getAttribute("aria-pressed")).toBe("false");
		await pick.click();
		const picking = planner.getByRole("button", { name: "Click a point on the globe" });
		expect(await picking.getAttribute("aria-pressed")).toBe("true");
		await picking.click();
		expect(await pick.getAttribute("aria-pressed")).toBe("false");
		await planner.getByRole("button", { name: "Find imaging passes" }).click();
		const bars = page.locator(".gx-sat-tl-pass");
		await bars.first().waitFor();
		expect(await bars.count()).toBe(2);
		expect(await bars.first().getAttribute("title")).toContain("LANDSAT 8, peak ");
		expect(await bars.nth(1).getAttribute("title")).toContain("SENTINEL-1, peak ");
		expect(await bars.first().getAttribute("aria-pressed")).toBe("false");
		await bars.first().click();
		expect(await bars.first().getAttribute("aria-pressed")).toBe("true");
		expect(await bars.nth(1).getAttribute("aria-pressed")).toBe("false");
		expect(await page.locator(".gx-sat-card h2").textContent()).toBe("LANDSAT 8");
		expect(await planner.locator(".gx-sat-pass").count()).toBe(2);
		await page.getByRole("button", { name: "Sensor capabilities" }).click();
		const showMore = page.getByRole("button", { name: "Show more…" });
		expect(await showMore.getAttribute("aria-expanded")).toBe("false");
		await showMore.click();
		const showLess = page.getByRole("button", { name: "Show less" });
		expect(await showLess.getAttribute("aria-expanded")).toBe("true");
		await page.locator(".gx-sat-tools").getByRole("button", { name: "Add layer" }).click();
		const menu = page.locator(".gx-sat-add-menu");
		await menu.waitFor();
		expect(await menu.getByText("No sources available").count()).toBe(1);
		expect(await menu.getByText("Built-in").count()).toBe(0);
		expect(await menu.getByRole("menuitem", { name: "Add a custom source…" }).count()).toBe(1);
	} finally {
		await page.context().close();
	}
}, 240_000);
