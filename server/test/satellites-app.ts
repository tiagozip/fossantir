import { expect } from "bun:test";
import { join } from "node:path";
import type { Browser, BrowserType } from "playwright";

export const root = join(import.meta.dir, "../..");
export const shell =
	'<html class="bp6-dark"><head><link rel="stylesheet" href="/core.css"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>';

export const elements = (meanMotion: number, inclination: number, raan: number, anomaly: number) => ["2026-11-20T00:00:00.000000", meanMotion, 0.0005, inclination, raan, 90, anomaly, 0.0001, 0, 0];

export const catalog = {
	refreshedAt: "2026-11-20T00:00:00.000Z",
	count: 4,
	satellites: [
		{ id: 25544, name: "ISS (ZARYA)", type: "Space stations", country: "ISS", orbit: "LEO", perigee: 410, apogee: 420, period: 92, operator: "NASA", e: elements(15.5, 51.6, 120, 10) },
		{ id: 39084, name: "LANDSAT 8", type: "Earth imaging", country: "US", launched: 2013, orbit: "SSO", perigee: 700, apogee: 710, period: 99, sensor: "MSI", resolution: 30, operator: "NASA / USGS", e: elements(14.57, 98.2, 40, 200) },
		{ id: 46292, name: "SENTINEL-1", type: "Earth imaging", country: "ESA", launched: 2014, orbit: "SSO", perigee: 690, apogee: 695, period: 99, sensor: "SAR", resolution: 5, operator: "ESA", e: elements(14.59, 98.18, 60, 15) },
		{ id: 43013, name: "SKYSAT 14", type: "Earth imaging", country: "US", launched: 2020, orbit: "SSO", perigee: 480, apogee: 490, period: 94, sensor: "EO", resolution: 0.5, operator: "Planet", e: elements(15.21, 97.3, 200, 110) },
	],
};

export let browser: Browser;
export let assets: Awaited<ReturnType<typeof Bun.build>>;
export let worker = "";

export const start = async (chromium: BrowserType) => {
	assets = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(assets.success).toBe(true);
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/satellites.worker.ts")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	expect(built.success).toBe(true);
	worker = await built.outputs[0].text();
	browser = await chromium.launch();
};

export const stop = () => browser?.close();

export const open = async (viewport = { width: 1280, height: 800 }, hasTouch = false, withLayer = false) => {
	const context = await browser.newContext({ viewport, hasTouch });
	const page = await context.newPage();
	await context.route("**/*", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/workspace/satellites") return route.fulfill({ contentType: "text/html", body: shell });
		if (path === "/core.css") return route.fulfill({ path: join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		if (path === "/gotham/assets/satellites-worker.js") return route.fulfill({ contentType: "text/javascript", body: worker });
		if (path === "/gotham/api/satellites") return route.fulfill({ json: catalog });
		if (path === "/gotham/api/live/sources") return route.fulfill({ json: { data: withLayer ? [{ id: "coastal", name: "Coastal imaging stations", kind: "geojson", refreshSeconds: 60, color: "#72CA9B", icon: "layer", builtin: false }, { id: "survey", name: "Ocean survey", kind: "tle", refreshSeconds: 60, color: "#AB83D9", icon: "satellite", builtin: false }] : [] } });
		if (path === "/gotham/api/live/sources/survey/data") return route.fulfill({ json: { id: "survey", kind: "tle", fetchedAt: new Date().toISOString(), orbits: [{ NORAD_CAT_ID: 12345, OBJECT_NAME: "OCEAN OBSERVER", EPOCH: "2026-11-20T00:00:00Z", MEAN_MOTION: 15, ECCENTRICITY: 0.001, INCLINATION: 98, RA_OF_ASC_NODE: 0, ARG_OF_PERICENTER: 0, MEAN_ANOMALY: 0 }] } });
		if (path === "/gotham/api/live/sources/coastal/data") return route.fulfill({ json: { id: "coastal", kind: "geojson", fetchedAt: new Date().toISOString(), features: [{ id: "station", name: "Coastal imaging station", geometry: { type: "Point", coordinates: [-30, 20] }, props: { status: "available" }, source: "coastal" }] } });
		if (path.startsWith("https://server.arcgisonline.com")) return route.abort();
		const asset = assets.outputs.find((o) => o.path.endsWith(path.replace("app.", "main.")));
		if (asset) return route.fulfill({ contentType: asset.type, body: await asset.text() });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto("http://localhost/workspace/satellites", { waitUntil: "domcontentloaded" });
	await page.waitForTimeout(3000);
	await page.locator("aside[aria-label=\"Sensor capabilities\"]").waitFor();
	return page;
};
