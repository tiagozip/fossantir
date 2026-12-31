import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";

const root = join(import.meta.dir, "../..");

const elements = (meanMotion: number, anomaly: number) => ["2026-11-20T00:00:00.000000", meanMotion, 0.0005, 98.2, 40, 90, anomaly, 0.0001, 0, 0];

const catalog = {
	refreshedAt: "2026-11-20T00:00:00.000Z",
	count: 2,
	satellites: [
		{ id: 39084, name: "LANDSAT 8", type: "Earth imaging", country: "US", launched: 2013, orbit: "SSO", perigee: 700, apogee: 710, period: 99, sensor: "MSI", resolution: 30, operator: "NASA / USGS", e: elements(14.57, 200) },
		{ id: 46292, name: "SENTINEL-1", type: "Earth imaging", country: "ESA", launched: 2014, orbit: "SSO", perigee: 690, apogee: 695, period: 99, sensor: "SAR", resolution: 5, operator: "ESA", e: elements(14.59, 15) },
	],
};

const workerStub = 'self.onmessage=(event)=>{if(event.data.type==="load")postMessage({type:"loaded",count:event.data.sats.length});};';

test("a read-only simulation offers no pass planner from the globe menu", async () => {
	const scratch = await mkdtemp(join(root, ".satellites-read-only-"));
	let browser: Browser | undefined;
	let server: ReturnType<typeof Bun.serve> | undefined;
	try {
		const entry = join(scratch, "entry.tsx");
		await Bun.write(entry, `import React from "react"; import { createRoot } from "react-dom/client"; import { Satellites } from "../web/gotham/satellites"; createRoot(document.getElementById("root")).render(<Satellites />);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
		expect(build.success).toBe(true);
		const jsOutput = build.outputs.find((o) => o.path.endsWith(".js"));
		const cssOutput = build.outputs.find((o) => o.path.endsWith(".css"));
		expect(jsOutput).toBeDefined();
		expect(cssOutput).toBeDefined();
		const js = await jsOutput?.text();
		const css = await cssOutput?.text();
		server = Bun.serve({
			port: 0,
			fetch(request) {
				const path = new URL(request.url).pathname;
				if (path === "/app.js") return new Response(js ?? "", { headers: { "content-type": "text/javascript" } });
				if (path === "/app.css") return new Response(css ?? "", { headers: { "content-type": "text/css" } });
				if (path === "/core.css") return new Response(Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")));
				if (path === "/s/assets/satellites-worker.js") return new Response(workerStub, { headers: { "content-type": "text/javascript" } });
				if (path === "/workspace/satellites") return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/core.css"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" data-public-token="fixture"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
				if (path === "/gotham/api/satellites") return Response.json(catalog);
				if (path === "/gotham/api/live/sources") return Response.json({ data: [{ id: "coastal", name: "Coastal imaging stations", kind: "geojson", refreshSeconds: 60, color: "#72CA9B", icon: "layer", builtin: true }] });
				if (path === "/s/fixture/data") return Response.json({ version: 1, token: "fixture", kind: "simulations", app: "satellites", param: "simulation", title: "Shared coverage", label: "Simulation", publishedAt: "2026-11-20T00:00:00.000Z", item: null, ontology: { types: [], objects: [] } });
				return Response.json({ data: [] });
			},
		});
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.route("https://server.arcgisonline.com/**", (route) => route.abort());
		await page.goto(`http://127.0.0.1:${server.port}/workspace/satellites`);
		await page.locator(".gx-sat-canvas").waitFor();
		await page.waitForTimeout(1500);
		expect(await page.getByRole("button", { name: "Pass planner" }).count()).toBe(0);
		expect(await page.getByRole("button", { name: "Simulation parameters" }).count()).toBe(0);
		await page.locator(".gx-sat-canvas").click({ button: "right", position: { x: 640, y: 400 }, force: true });
		const menu = page.locator(".gx-sat-menu");
		await menu.waitFor();
		expect(await menu.getByRole("menuitem", { name: "Plan passes over this point" }).count()).toBe(0);
		expect(await menu.getByRole("menuitem", { name: "Set as planner point" }).count()).toBe(0);
		expect(await menu.getByRole("menuitem", { name: "Go live" }).count()).toBe(1);
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		expect(await page.locator('aside[aria-label="Pass planner"]').count()).toBe(0);
		await page.locator('aside[aria-label="Sensor capabilities"]').waitFor();
		expect(await page.getByRole("button", { name: "Go Live" }).count()).toBe(1);
		await page.getByRole("button", { name: "Add layer" }).click();
		const layerMenu = page.locator(".gx-sat-add-menu");
		await layerMenu.waitFor();
		expect(await layerMenu.getByRole("option", { name: "Coastal imaging stations" }).count()).toBe(1);
		expect(await layerMenu.getByRole("menuitem", { name: /Add a custom source/ }).count()).toBe(0);
	} finally {
		await browser?.close();
		server?.stop(true);
		await rm(scratch, { recursive: true, force: true });
	}
}, 240_000);
