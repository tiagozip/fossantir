import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("satellite catalog reports load, filter and disclosure states", async () => {
	const build = await Bun.build({
		entrypoints: [join(root, "web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("missing js output");
	const css = ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/satellites.css"].map((path) => readFileSync(join(root, path), "utf8")).join("\n");
	let release = () => {};
	let releaseSave = () => {};
	let releaseSource = () => {};
	let releaseLayer = () => {};
	let requests = 0;
	let saves = 0;
	let sourcesAdded = 0;
	let layerRequests = 0;
	const waitForServer = async (ready: () => boolean) => {
		const deadline = Date.now() + 60_000;
		while (!ready()) {
			if (Date.now() >= deadline) throw new Error("The held request did not reach the fixture server.");
			await Bun.sleep(10);
		}
	};
	const server = Bun.serve({
		port: 0,
		idleTimeout: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/workspace/satellites") return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
			if (path === "/gotham/api/satellites") {
				requests++;
				await new Promise<void>((resolve) => { release = resolve; });
				return requests <= 4
					? Response.json({}, { status: 503 })
					: requests === 5
						? Response.json({ refreshedAt: null, count: 0, satellites: [] })
						: Response.json({
								refreshedAt: "2026-11-30T10:00:00Z",
								count: 2,
								satellites: [
									{ id: 39084, name: "LANDSAT 8", type: "Earth imaging", country: "United States", launched: 2013, orbit: "SSO", perigee: 701, apogee: 703, period: 99, sensor: "Optical", resolution: 15, operator: "USGS", e: ["2026-11-30T00:00:00", 14.57, 0.0001, 98.2, 40, 90, 120, 0, 0, 0] },
									{ id: 40697, name: "SENTINEL-2A", type: "Earth imaging", country: "European Space Agency", launched: 2015, orbit: "SSO", perigee: 786, apogee: 786, period: 101, sensor: "Multispectral", resolution: 10, operator: "ESA", e: ["2026-11-30T00:00:00", 14.3, 0.0001, 98.6, 80, 75, 200, 0, 0, 0] },
								],
							});
			}
			if (path === "/gotham/api/v1/simulations" && request.method === "POST") {
				saves++;
				await new Promise<void>((resolve) => {
					releaseSave = resolve;
				});
				return saves <= 2 ? Response.json({}, { status: 503 }) : Response.json({ id: "sim-1", title: "Civilian imaging windows", createdAt: "2026-11-30T10:00:00Z", updatedAt: "2026-11-30T10:00:00Z" });
			}
			if (path === "/gotham/api/v1/sources" && request.method === "POST") {
				sourcesAdded++;
				await new Promise<void>((resolve) => {
					releaseSource = resolve;
				});
				return sourcesAdded <= 2 ? Response.json({}, { status: 503 }) : Response.json({ id: "coastline", createdAt: "2026-11-30T10:00:00Z", updatedAt: "2026-11-30T10:00:00Z" });
			}
			if (path === "/gotham/api/live/sources/stations/data") {
				layerRequests++;
				await new Promise<void>((resolve) => {
					releaseLayer = resolve;
				});
				return Response.json({ id: "stations", kind: "geojson", fetchedAt: "2026-11-30T10:00:00Z", features: [], ...(layerRequests <= 2 ? { error: "Source unavailable" } : {}) });
			}
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, defaults: {}, apps: { satellites: { enabled: true } } });
			if (path === "/gotham/api/users/me") return Response.json({ id: "u1", username: "analyst", displayName: "Analyst", initials: "AN" });
			if (path === "/gotham/api/users/me/prefs") return Response.json({ stars: [], favorites: [], muted: [], seen: {} });
		if (path === "/gotham/api/live/sources") {
				return Response.json({ data: [{ id: "stations", name: "Space stations", kind: "geojson", refreshSeconds: 60, color: "#4C90F0", icon: "satellite", builtin: true }] });
			}
			if (path.endsWith("worker.js")) return new Response("self.onmessage=()=>{}", { headers: { "content-type": "text/javascript" } });
			return Response.json({ data: [] });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
		await page.route("https://**/*", (route) => route.abort());
		await page.goto(`http://localhost:${server.port}/workspace/satellites`);
		const panel = page.getByRole("complementary", { name: "Sensor capabilities" });
		await panel.getByRole("status").filter({ hasText: "Loading catalog" }).waitFor();
		expect(requests).toBe(1);
		expect(await panel.getByRole("button", { name: "Retry", exact: true }).count()).toBe(0);
		release();
		await panel.getByRole("alert").waitFor();
		expect(await panel.getByRole("alert").textContent()).toBe("Could not load the satellite catalog.");
		expect(await panel.getByText("Loading catalog…").count()).toBe(0);
		const retryCatalog = panel.getByRole("button", { name: "Retry", exact: true });
		await retryCatalog.focus();
		await retryCatalog.press("Enter");
		await panel.getByRole("status").filter({ hasText: "Loading catalog" }).waitFor();
		await page.waitForFunction(() => !document.querySelector('[role="alert"]'));
		expect(requests).toBe(2);
		expect(await panel.getByRole("button", { name: "Retry", exact: true }).count()).toBe(0);
		release();
		await panel.getByRole("alert").waitFor();
		expect(await retryCatalog.evaluate((element) => document.activeElement === element)).toBe(true);
		await retryCatalog.press("Enter");
		await panel.getByRole("status").filter({ hasText: "Loading catalog" }).waitFor();
		expect(requests).toBe(3);
		await panel.locator(".gx-sat-head > span").click();
		release();
		await panel.getByRole("alert").waitFor();
		expect(await retryCatalog.evaluate((element) => document.activeElement === element)).toBe(false);
		await retryCatalog.press("Enter");
		await panel.getByRole("status").filter({ hasText: "Loading catalog" }).waitFor();
		expect(requests).toBe(4);
		const layersRail = page.getByRole("navigation", { name: "Satellite panels" }).getByRole("button", { name: "Layers", exact: true });
		await layersRail.click();
		release();
		await page.getByRole("navigation", { name: "Satellite panels" }).getByRole("button", { name: "Sensor capabilities", exact: true }).click();
		await panel.getByRole("alert").waitFor();
		expect(await retryCatalog.evaluate((element) => document.activeElement === element)).toBe(false);
		await retryCatalog.press("Enter");
		await panel.getByRole("status").filter({ hasText: "Loading catalog" }).waitFor();
		expect(requests).toBe(5);
		release();
		await panel.getByRole("status").filter({ hasText: "No satellites in the catalog." }).waitFor();
		expect(await panel.getByText("0 Total Satellites").count()).toBe(1);
		expect(await panel.getByRole("slider").count()).toBe(0);
		expect(await panel.getByRole("button", { name: "Search Object Type" }).count()).toBe(0);
		expect(await panel.getByRole("button", { name: "Open Simulation Parameters" }).isEnabled()).toBe(true);
		const nav = page.getByRole("navigation", { name: "Satellite panels" });
		expect(await nav.getByRole("button", { name: "Sensor capabilities" }).getAttribute("aria-pressed")).toBe("true");
		expect(await nav.getByRole("button", { name: "Layers" }).getAttribute("aria-pressed")).toBe("false");
		expect(await nav.getByRole("button", { name: "Simulation parameters" }).getAttribute("aria-expanded")).toBe("false");
		for (const [railName, panelName] of [["Sensor capabilities", "Sensor capabilities"], ["Pass planner", "Pass planner"], ["Layers", "Layers"]]) {
			const railButton = nav.getByRole("button", { name: railName });
			if (await railButton.getAttribute("aria-pressed") !== "true") await railButton.click();
			const close = page.getByRole("complementary", { name: panelName }).getByRole("button", { name: "Close panel" });
			await close.focus();
			await close.press("Enter");
			await page.getByRole("complementary", { name: panelName }).waitFor({ state: "hidden" });
			expect(await railButton.evaluate((element) => document.activeElement === element)).toBe(true);
			expect(await railButton.getAttribute("aria-pressed")).toBe("false");
		}
		await page.goto(`http://localhost:${server.port}/workspace/satellites`);
		await panel.getByRole("status").filter({ hasText: "Loading catalog" }).waitFor();
		release();
		await panel.getByText("2 Total Satellites").waitFor();
		const optical = panel.locator(".gx-sat-row").filter({ hasText: "Optical" });
		expect(await optical.getAttribute("aria-pressed")).toBe("false");
		await optical.focus();
		await optical.press("Enter");
		expect(await optical.getAttribute("aria-pressed")).toBe("true");
		expect(await optical.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await panel.getByText("1 Total Satellites").count()).toBe(1);
		const searchCountry = panel.getByRole("button", { name: "Search Country" });
		expect(await searchCountry.getAttribute("aria-expanded")).toBe("false");
		await searchCountry.click();
		expect(await searchCountry.getAttribute("aria-expanded")).toBe("true");
		const countryInput = panel.getByRole("textbox", { name: "Filter Country" });
		expect(await countryInput.evaluate((element) => document.activeElement === element)).toBe(true);
		await countryInput.fill("no-such-country");
		await panel.getByRole("status").filter({ hasText: "No matching options." }).waitFor();
		await countryInput.press("Escape");
		expect(await searchCountry.getAttribute("aria-expanded")).toBe("false");
		expect(await searchCountry.evaluate((element) => document.activeElement === element)).toBe(true);
		await searchCountry.click();
		expect(await countryInput.inputValue()).toBe("");
		expect(await panel.getByRole("status").filter({ hasText: "No matching options." }).count()).toBe(0);
		await countryInput.fill("no-such-country");
		await searchCountry.click();
		await searchCountry.click();
		expect(await countryInput.inputValue()).toBe("");
		await page.setViewportSize({ width: 854, height: 480 });
		await panel.getByRole("slider").first().press("ArrowRight");
		const noMatches = panel.getByRole("status").filter({ hasText: "No satellites match the filters." });
		await noMatches.waitFor();
		const scroll = panel.locator(".gx-sat-scroll");
		await page.waitForFunction(() => document.querySelector('.gx-sat-panel[aria-label="Sensor capabilities"] .gx-sat-scroll')?.scrollTop === 0);
		expect(await noMatches.evaluate((element) => {
			const bounds = element.getBoundingClientRect();
			const container = element.closest(".gx-sat-scroll")?.getBoundingClientRect();
			return !!container && bounds.top >= container.top && bounds.bottom <= container.bottom;
		})).toBe(true);
		expect(await scroll.evaluate((element) => element.scrollTop)).toBe(0);
		const clearFilters = panel.getByRole("button", { name: "Clear filters" });
		await clearFilters.focus();
		await clearFilters.press("Enter");
		await noMatches.waitFor({ state: "hidden" });
		expect(await panel.locator(".gx-sat-total").evaluate((element) => document.activeElement === element)).toBe(true);
		await page.setViewportSize({ width: 1440, height: 900 });
		expect(await optical.getAttribute("aria-pressed")).toBe("false");
		expect(await panel.getByText("2 Total Satellites").count()).toBe(1);
		await page.locator(".gx-sat-tools").getByRole("button", { name: "Add layer" }).click();
		await page.getByRole("option", { name: "Space stations" }).waitFor();
		const layerRequest = page.waitForRequest("**/gotham/api/live/sources/stations/data");
		await page.getByRole("option", { name: "Space stations" }).click();
		await layerRequest;
		await page.keyboard.press("Escape");
		const layerMenuTrigger = page.locator(".gx-sat-tools").getByRole("button", { name: "Add layer" });
		await page.getByRole("option", { name: "Space stations" }).waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement === document.querySelector(".gx-sat-tools button"));
		expect(await layerMenuTrigger.evaluate((element) => document.activeElement === element)).toBe(true);
		await layerMenuTrigger.click();
		await page.getByRole("option", { name: "Space stations" }).waitFor();
		const layersRailButton = nav.getByRole("button", { name: "Layers" });
		await layersRailButton.click();
		await page.getByRole("option", { name: "Space stations" }).waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement === document.querySelector('[aria-label="Satellite panels"] [aria-label="Layers"]'));
		expect(await layersRailButton.evaluate((element) => document.activeElement === element)).toBe(true);
		await nav.getByRole("button", { name: "Sensor capabilities" }).click();
		await layerMenuTrigger.click();
		await page.getByRole("option", { name: "Space stations" }).waitFor();
		await layersRailButton.click();
		const laterFocus = page.getByRole("complementary", { name: "Layers" }).getByRole("button", { name: "Close panel" });
		await laterFocus.focus();
		await page.waitForTimeout(400);
		expect(await laterFocus.evaluate((element) => document.activeElement === element)).toBe(true);
		await nav.getByRole("button", { name: "Sensor capabilities" }).click();
		await layerMenuTrigger.click();
		await page.getByRole("option", { name: "Space stations" }).waitFor();
		await page.getByRole("option", { name: "Space stations" }).focus();
		await page.keyboard.press("Escape");
		await page.getByRole("option", { name: "Space stations" }).waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement === document.querySelector(".gx-sat-tools button"));
		expect(await layerMenuTrigger.evaluate((element) => document.activeElement === element)).toBe(true);
		await layersRailButton.click();
		const layer = page.getByRole("complementary", { name: "Layers" }).locator(".gx-sat-layer");
		await layer.waitFor();
		expect(await layer.locator(".gx-sat-count").textContent()).toBe("…");
		releaseLayer();
		await page.waitForFunction(() => document.querySelector('.gx-sat-panel[aria-label="Layers"] .gx-sat-count')?.textContent === "failed");
		const layersPanel = page.getByRole("complementary", { name: "Layers" });
		expect(await layersPanel.getByRole("alert").textContent()).toContain("Space stations: Source unavailable");
		const layerRetryRequest = page.waitForRequest("**/gotham/api/live/sources/stations/data");
		const retryLayers = layersPanel.getByRole("button", { name: "Retry layers" });
		await retryLayers.focus();
		await retryLayers.press("Enter");
		await layerRetryRequest;
		await waitForServer(() => layerRequests === 2);
		expect(layerRequests).toBe(2);
		expect(await retryLayers.isDisabled()).toBe(true);
		releaseLayer();
		await page.waitForFunction(() => !document.querySelector('.gx-sat-panel[aria-label="Layers"] button[disabled]'));
		expect(await retryLayers.evaluate((element) => document.activeElement === element)).toBe(true);
		const finalLayerRetry = page.waitForRequest("**/gotham/api/live/sources/stations/data");
		await retryLayers.press("Enter");
		await finalLayerRetry;
		await waitForServer(() => layerRequests === 3);
		expect(layerRequests).toBe(3);
		releaseLayer();
		await page.waitForFunction(() => document.querySelector('.gx-sat-panel[aria-label="Layers"] .gx-sat-count')?.textContent === "0");
		expect(await layersPanel.getByRole("alert").count()).toBe(0);
		expect(await layer.locator(".gx-sat-count").textContent()).toBe("0");
		expect(await layersPanel.getByRole("button", { name: "Add layer" }).evaluate((element) => document.activeElement === element)).toBe(true);
		const removeLayer = layer.getByRole("button", { name: "Remove Space stations" });
		await removeLayer.focus();
		await removeLayer.press("Enter");
		await layer.waitFor({ state: "hidden" });
		const addLayer = page.getByRole("complementary", { name: "Layers" }).getByRole("button", { name: "Add layer" });
		expect(await addLayer.evaluate((element) => document.activeElement === element)).toBe(true);
		const settingsTrigger = nav.getByRole("button", { name: "Simulation parameters" });
		await settingsTrigger.focus();
		await settingsTrigger.press("Enter");
		const dialog = page.getByRole("dialog", { name: "Simulation parameters" });
		await dialog.waitFor();
		expect(await settingsTrigger.getAttribute("aria-expanded")).toBe("true");
		const name = dialog.getByRole("textbox", { name: "Name" });
		await name.fill("Civilian imaging windows");
		const save = dialog.getByRole("button", { name: "Save as file" });
		await save.focus();
		await save.press("Enter");
		await page.waitForFunction(() => document.querySelector('.bp6-dialog .bp6-spinner'));
		await waitForServer(() => saves === 1);
		expect(saves).toBe(1);
		expect(await dialog.getByRole("button", { name: "Close" }).count()).toBe(0);
		expect(await name.isDisabled()).toBe(true);
		await page.keyboard.press("Escape");
		expect(await dialog.isVisible()).toBe(true);
		releaseSave();
		await dialog.getByRole("alert").waitFor();
		expect(await dialog.getByRole("alert").textContent()).toBe("Could not save the simulation.");
		expect(await name.isEnabled()).toBe(true);
		expect(await name.inputValue()).toBe("Civilian imaging windows");
		const retrySave = dialog.getByRole("button", { name: "Retry save" });
		expect(await retrySave.evaluate((element) => document.activeElement === element)).toBe(true);
		const retrySaveRequest = page.waitForRequest((request) => request.url().endsWith("/gotham/api/v1/simulations") && request.method() === "POST");
		await retrySave.press("Enter");
		await retrySaveRequest;
		await waitForServer(() => saves === 2);
		expect(saves).toBe(2);
		expect(await dialog.getByRole("button", { name: "Close" }).count()).toBe(0);
		await page.locator(".bp6-overlay-backdrop").click({ position: { x: 4, y: 4 }, force: true });
		releaseSave();
		await dialog.getByRole("alert").waitFor();
		expect(await retrySave.evaluate((element) => document.activeElement === element)).toBe(false);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await settingsTrigger.focus();
		await settingsTrigger.press("Enter");
		await dialog.waitFor();
		expect(await dialog.getByRole("alert").count()).toBe(0);
		expect(await name.inputValue()).toBe("Civilian imaging windows");
		const finalSaveRequest = page.waitForRequest((request) => request.url().endsWith("/gotham/api/v1/simulations") && request.method() === "POST");
		await dialog.getByRole("button", { name: "Save as file" }).press("Enter");
		await finalSaveRequest;
		await waitForServer(() => saves === 3);
		expect(saves).toBe(3);
		releaseSave();
		await dialog.waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement === document.querySelector('[aria-label="Satellite panels"] [aria-label="Simulation parameters"]'));
		expect(await settingsTrigger.getAttribute("aria-expanded")).toBe("false");
		expect(await settingsTrigger.evaluate((element) => document.activeElement === element)).toBe(true);
		await nav.getByRole("button", { name: "Sensor capabilities" }).click();
		const inlineTrigger = panel.getByRole("button", { name: "Open Simulation Parameters" });
		await inlineTrigger.focus();
		await inlineTrigger.press("Enter");
		await dialog.waitFor();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		expect(await inlineTrigger.evaluate((element) => document.activeElement === element)).toBe(true);
		await layerMenuTrigger.click();
		await page.getByRole("menuitem", { name: "Add a custom source…" }).click();
		const sourceDialog = page.getByRole("dialog", { name: "Add a live source" });
		await sourceDialog.waitFor();
		const sourceName = sourceDialog.getByRole("textbox", { name: "Name" });
		await sourceName.fill("Coastline observations");
		const url = sourceDialog.getByRole("textbox", { name: "URL", exact: true });
		await url.fill("https://example.test/coastline.geojson");
		const addSource = sourceDialog.getByRole("button", { name: "Add source", exact: true });
		await addSource.focus();
		await page.waitForFunction(() => {
			const button = document.querySelector('.bp6-dialog button.bp6-intent-primary');
			return document.activeElement === button;
		});
		await addSource.press("Enter");
		await page.waitForFunction(() => !!document.querySelector('.bp6-dialog .bp6-spinner'));
		await waitForServer(() => sourcesAdded === 1);
		expect(sourcesAdded).toBe(1);
		expect(await sourceName.isDisabled()).toBe(true);
		expect(await url.isDisabled()).toBe(true);
		expect(await sourceDialog.getByRole("button", { name: "Close" }).count()).toBe(0);
		await page.keyboard.press("Escape");
		expect(await sourceDialog.isVisible()).toBe(true);
		releaseSource();
		await sourceDialog.getByRole("alert").waitFor();
		expect(await sourceDialog.getByRole("alert").textContent()).toBe("Could not add the source.");
		expect(await sourceName.inputValue()).toBe("Coastline observations");
		expect(await url.inputValue()).toBe("https://example.test/coastline.geojson");
		const retrySource = sourceDialog.getByRole("button", { name: "Retry add source", exact: true });
		expect(await retrySource.evaluate((element) => document.activeElement === element)).toBe(true);
		await retrySource.press("Enter");
		await page.waitForFunction(() => !!document.querySelector('.bp6-dialog .bp6-spinner'));
		await waitForServer(() => sourcesAdded === 2);
		expect(sourcesAdded).toBe(2);
		await page.locator(".bp6-overlay-backdrop").click({ position: { x: 4, y: 4 }, force: true });
		releaseSource();
		await sourceDialog.getByRole("alert").waitFor();
		expect(await retrySource.evaluate((element) => document.activeElement === element)).toBe(false);
		await page.keyboard.press("Escape");
		await sourceDialog.waitFor({ state: "hidden" });
		await layerMenuTrigger.click();
		await page.getByRole("menuitem", { name: "Add a custom source…" }).click();
		await sourceDialog.waitFor();
		expect(await sourceDialog.getByRole("alert").count()).toBe(0);
		expect(await sourceName.inputValue()).toBe("Coastline observations");
		await sourceDialog.getByRole("button", { name: "Add source", exact: true }).press("Enter");
		await page.waitForFunction(() => !!document.querySelector('.bp6-dialog .bp6-spinner'));
		await page.waitForFunction(() => document.querySelector('.bp6-dialog .bp6-spinner')?.getBoundingClientRect().width > 0);
		await waitForServer(() => sourcesAdded === 3);
		expect(sourcesAdded).toBe(3);
		releaseSource();
		await sourceDialog.waitFor({ state: "hidden" });
	} finally {
		release();
		releaseSave();
		releaseSource();
		releaseLayer();
		await browser.close();
		server.stop(true);
	}
}, 900_000);
