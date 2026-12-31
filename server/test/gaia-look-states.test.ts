import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Locator } from "playwright";
import { expect as expectBrowser } from "../../scripts/playwright-expect";
import { pauseSoon } from "./clock-pause";
import { holdShellPoll } from "./shell-poll";

const ROOT = join(import.meta.dir, "../..");

test("gaia selection panel renders loading, empty, popover, and collapsed states", async () => {
	const build = await Bun.build({
		entrypoints: [join(ROOT, "web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	expect(build.success).toBe(true);
	const js = await build.outputs[0].text();
	const apiBuild = await Bun.build({ entrypoints: [join(ROOT, "web/gotham/api.ts")], target: "browser", format: "esm" });
	expect(apiBuild.success).toBe(true);
	const apiJs = await apiBuild.outputs[0].text();
	const fontStyle = readFileSync(join(ROOT, "server/services/gotham.ts"), "utf8").match(/<style>(@font-face[^<]+)<\/style>/)?.[1];
	if (!fontStyle) throw new Error("Gotham shell font definitions were not found");
	const css = `${fontStyle}\n${readFileSync(join(ROOT, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(ROOT, "web/gotham/gotham.css"), "utf8")}`;

	let releaseLinks = () => {};
	const linksGate = new Promise<void>((resolve) => {
		releaseLinks = resolve;
	});
	let firstLinkRequested = () => {};
	const firstRequest = new Promise<void>((resolve) => {
		firstLinkRequested = resolve;
	});

	let objectTypeRequests = 0;
	let linkTypeRequests = 0;
	let heathrowLinkRequests = 0;
	let sharedLinkRequests = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 0,
		fetch: async (req) => {
			const url = new URL(req.url);
			if (url.pathname === "/api-test.js") return new Response(apiJs, { headers: { "content-type": "text/javascript" } });
			if (/^\/assets\/content-addressable-storage\/frontend\/[a-f0-9]{64}\.woff2$/.test(url.pathname)) return new Response(Bun.file(join(ROOT, "bundles/frontend", url.pathname.split("/").at(-1) ?? "")), { headers: { "content-type": "font/woff2" } });
			if (url.pathname === "/api/v2/ontologies/fossantir/objectTypes/shared/outgoingLinkTypes") {
				sharedLinkRequests++;
				return sharedLinkRequests === 1 ? Response.json({}, { status: 503 }) : Response.json({ data: [{ apiName: "related" }] });
			}
			if (url.pathname === "/workspace/gaiaHomeApp") {
				return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/gotham/assets/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/gotham/assets/app.js"></script></body></html>', {
					headers: { "content-type": "text/html; charset=utf-8" },
				});
			}
			if (url.pathname === "/gotham/assets/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (url.pathname === "/gotham/assets/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (url.pathname === "/gotham/assets/maplibre-worker.js") return new Response("self.onmessage=()=>{};", { headers: { "content-type": "text/javascript" } });
			if (url.pathname === "/gotham/api/settings") {
				return Response.json({
					product: "gotham",
					admin: true,
					defaults: { gaiaBasemap: "dark", gaiaMode: "map", workbenchStages: [] },
					apps: { gaia: { enabled: true } },
				});
			}
			if (url.pathname === "/gotham/api/users/me") return Response.json({ id: "u1", username: "analyst", displayName: "Analyst", email: "a@example.test", initials: "AN", isAdmin: true });
			if (url.pathname === "/gotham/api/users/me/prefs") return Response.json({ stars: [], favorites: [], muted: [], seen: {} });
			if (url.pathname === "/gotham/api/live/sources") return Response.json({ data: [] });
			if (url.pathname.startsWith("/gotham/api/v1/")) return Response.json({ data: [] });
			if (url.pathname === "/api/v2/ontologies/fossantir/objectTypes") {
				objectTypeRequests++;
				if (objectTypeRequests === 1) return Response.json({ error: "Unavailable" }, { status: 503 });
				return Response.json({
					data: [
						{
							apiName: "airports",
							displayName: "Airport",
							pluralDisplayName: "Airports",
							primaryKey: "code",
							titleProperty: "name",
							properties: {
								code: { displayName: "Code", dataType: { type: "string" } },
								name: { displayName: "Name", dataType: { type: "string" } },
								lat: { displayName: "Latitude", dataType: { type: "double" } },
								lon: { displayName: "Longitude", dataType: { type: "double" } },
							},
						},
					],
				});
			}
			if (url.pathname === "/api/v2/ontologies/fossantir/objects/airports") {
				return Response.json({
					data: [
						{ __apiName: "airports", __primaryKey: "OSL", code: "OSL", name: "Oslo Gardermoen", lat: 60.1976, lon: 11.1004, date: "2025-01-01" },
						{ __apiName: "airports", __primaryKey: "LHR", code: "LHR", name: "London Heathrow", lat: 51.4700, lon: -0.4543, date: "2025-01-05" },
					],
				});
			}
			if (url.pathname === "/api/v2/ontologies/fossantir/objectTypes/airports/outgoingLinkTypes") {
				linkTypeRequests++;
				if (linkTypeRequests === 1) return Response.json({ error: "Unavailable" }, { status: 503 });
				return Response.json({
					data: [{ apiName: "departing_flights", displayName: "Departing flights", objectTypeApiName: "flights", cardinality: "MANY" }],
				});
			}
			if (url.pathname === "/api/v2/ontologies/fossantir/objects/airports/OSL/links/departing_flights") {
				firstLinkRequested();
				await linksGate;
				return Response.json({ data: [{ __apiName: "flights", __primaryKey: "F-001", name: "Stale flight" }] });
			}
			if (url.pathname === "/api/v2/ontologies/fossantir/objects/airports/LHR/links/departing_flights") {
				heathrowLinkRequests++;
				if (heathrowLinkRequests === 1) return Response.json({ error: "Unavailable" }, { status: 503 });
				return Response.json({ data: [] });
			}
			return Response.json({});
		},
	});

	const browser = await chromium.launch();
	const createPage = async () => {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("**/*", (route) => new URL(route.request().url()).origin === `http://127.0.0.1:${server.port}` ? route.continue() : route.abort());
		return page;
	};
	try {
		const page = await createPage();
		let clockInstalled = false;
		const escapeEnterClick = async (item: Locator) => {
			if (!clockInstalled) {
				clockInstalled = true;
				await page.clock.install();
			}
			await pauseSoon(page);
			await page.keyboard.press("Escape");
			await page.keyboard.press("Enter");
			await item.dispatchEvent("click");
			await page.clock.resume();
		};
		await page.goto(`http://127.0.0.1:${server.port}/workspace/gaiaHomeApp`);
		const loadError = page.getByRole("alert");
		await expectBrowser(loadError).toContainText("Map layers could not be loaded.");
		await expectBrowser(page.getByText("Disconnected", { exact: true })).toBeVisible();
		expect(await page.locator(".gx-tree > .bp6-spinner").count()).toBe(0);
		await page.getByRole("button", { name: "Map legend", exact: true }).click();
		await expectBrowser(page.getByText("Map layers are unavailable", { exact: true })).toBeVisible();
		await page.waitForFunction(() => !!document.activeElement?.closest(".bp6-overlay-open"));
		await page.keyboard.press("Escape");
		await page.getByText("Map layers are unavailable", { exact: true }).waitFor({ state: "detached" });
		await loadError.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		await page.getByRole("button", { name: "Expand Airport" }).waitFor();
		expect(await page.getByRole("textbox", { name: "Search this map", exact: true }).evaluate(el => el === document.activeElement)).toBe(true);
		await page.getByRole("button", { name: "Expand Airport" }).click();
		await page.getByRole("button", { name: "Show Airport", exact: true }).click();
		expect(objectTypeRequests).toBe(2);
		await expectBrowser(loadError).not.toBeVisible();
		await expectBrowser(page.getByText("Connected", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Basemap", exact: true }).click();
		await expectBrowser(page.getByRole("menuitem", { name: "Esri Dark Gray" })).toBeVisible();
		const globeWorkspace = page.getByRole("menuitem", { name: "Globe workspace", exact: true });
		await globeWorkspace.focus();
		await escapeEnterClick(globeWorkspace);
		await globeWorkspace.waitFor({ state: "detached" });
		await expectBrowser(page.getByRole("button", { name: "Filters", exact: true })).not.toBeVisible();
		const drawingTools = page.getByRole("button", { name: "Drawing tools", exact: true });
		await drawingTools.click();
		const polygon = page.getByRole("menuitem", { name: "Polygon", exact: true });
		await expectBrowser(polygon).toBeVisible();
		await polygon.focus();
		await escapeEnterClick(polygon);
		await polygon.waitFor({ state: "detached" });
		expect(await drawingTools.evaluate((el) => el.classList.contains("gx-active"))).toBe(false);
		await drawingTools.click();
		await polygon.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Shift+Tab");
		await polygon.waitFor({ state: "detached" });
		expect(await page.getByRole("button", { name: "Basemap", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		await page.getByRole("button", { name: "Bookmarks", exact: true }).click();
		await expectBrowser(page.getByRole("menuitem", { name: "Bookmark this view" })).toBeVisible();
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Map legend", exact: true }).click();
		await expectBrowser(page.getByText("Airports", { exact: true })).toBeVisible();
		await page.waitForFunction(() => !!document.activeElement?.closest(".bp6-overlay-open"));
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		await page.getByText("Airports", { exact: true }).waitFor({ state: "detached" });
		expect(await page.getByRole("button", { name: "Bookmarks", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		const basemapMenu = page.getByRole("button", { name: "Basemap", exact: true });
		await basemapMenu.click();
		await globeWorkspace.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		await globeWorkspace.waitFor({ state: "detached" });
		expect(await drawingTools.evaluate((el) => el === document.activeElement)).toBe(true);
		await basemapMenu.click();
		await globeWorkspace.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Shift+Tab");
		await globeWorkspace.waitFor({ state: "detached" });
		expect(await page.getByRole("button", { name: "Create object", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		await basemapMenu.click();
		await page.waitForFunction(() => !!document.activeElement?.closest(".gx-gaia-floating-basemap-portal"));
		await page.keyboard.press("Escape");
		await globeWorkspace.waitFor({ state: "detached" });
		expect(await basemapMenu.evaluate((el) => el === document.activeElement)).toBe(true);
		const mapSearch = page.getByRole("textbox", { name: "Search this map", exact: true });
		await basemapMenu.click();
		await globeWorkspace.focus();
		await page.keyboard.press("Escape");
		await mapSearch.click();
		await globeWorkspace.waitFor({ state: "detached" });
		expect(await mapSearch.evaluate((el) => el === document.activeElement)).toBe(true);
		await basemapMenu.click();
		await globeWorkspace.focus();
		await page.keyboard.press("Escape");
		await basemapMenu.click();
		await globeWorkspace.press("Enter");
		await page.getByRole("menuitem", { name: "Map workspace", exact: true }).waitFor({ state: "detached" });
		expect(await basemapMenu.evaluate((el) => el === document.activeElement)).toBe(true);
		await page.getByRole("button", { name: "Filters", exact: true }).click();
		const filters = page.getByRole("complementary", { name: "Filters" });
		const startHandle = filters.getByRole("slider", { name: "Start date 2025-01-01" });
		await expectBrowser(startHandle).toBeVisible();
		await expectBrowser(filters.getByRole("slider", { name: "End date 2025-01-05" })).toBeVisible();
		await startHandle.press("ArrowRight");
		await expectBrowser(filters.getByRole("slider", { name: "Start date 2025-01-05" })).toBeVisible();
		await filters.getByRole("button", { name: "Reset", exact: true }).click();
		await expectBrowser(filters.getByRole("slider", { name: "Start date 2025-01-01" })).toBeVisible();
		await page.getByRole("button", { name: "Basemap", exact: true }).click();
		await page.getByRole("menuitem", { name: "Map workspace" }).click();
		await page.locator(".gx-tree-child", { hasText: "Oslo Gardermoen" }).click();

		const selection = page.getByRole("complementary", { name: "Selection", exact: true });
		const selectionRail = page.getByRole("navigation", { name: "Map panels" }).getByRole("button", { name: "Selection", exact: true });
		expect(await selectionRail.getAttribute("aria-pressed")).toBe("true");
		await expectBrowser(selection.locator(".gx-sel-title")).toHaveText("Oslo Gardermoen");
		const featured = selection.getByRole("button", { name: "Featured properties" });
		const additional = selection.getByRole("button", { name: "Additional properties" });
		const style = (button: typeof featured) => button.evaluate((el) => { const css = getComputedStyle(el); return { background: css.backgroundColor, fontSize: css.fontSize, letterSpacing: css.letterSpacing, borderTopColor: css.borderTopColor }; });
		await page.mouse.move(900, 400);
		expect(await page.evaluate(async () => {
			const faces = await document.fonts.load("600 11px source-sans-pro");
			return faces.some((face) => face.status === "loaded");
		})).toBe(true);
		expect(await featured.getAttribute("aria-expanded")).toBe("true");
		expect(await style(featured)).toEqual({ background: "rgb(28, 33, 39)", fontSize: "11px", letterSpacing: "0.22px", borderTopColor: "rgb(56, 62, 71)" });
		expect(await additional.getAttribute("aria-expanded")).toBe("false");
		expect(await style(additional)).toEqual({ background: "rgb(28, 33, 39)", fontSize: "10px", letterSpacing: "0.25px", borderTopColor: "rgba(0, 0, 0, 0)" });
		await additional.press("Space");
		expect(await additional.getAttribute("aria-expanded")).toBe("true");
		expect(await style(additional)).toEqual(await style(featured));
		await additional.click();
		await selection.locator(".gx-sel-section-head", { hasText: "Links" }).click();
		await expectBrowser(selection.getByRole("alert")).toContainText("Linked objects could not be loaded.");
		await selection.getByRole("alert").getByRole("button", { name: "Retry" }).click();
		await expectBrowser(selection.getByRole("status")).toHaveText("Loading linked objects");
		expect(linkTypeRequests).toBe(2);

		await firstRequest;
		await page.locator(".gx-tree-child", { hasText: "London Heathrow" }).click();
		await expectBrowser(selection.locator(".gx-sel-title")).toHaveText("London Heathrow");
		const linksError = selection.getByRole("alert");
		await expectBrowser(linksError).toContainText("Linked objects could not be loaded.");
		await expectBrowser(selection.getByText("No linked objects.")).not.toBeVisible();
		await expectBrowser(selection.getByText("Unavailable", { exact: true })).toBeVisible();
		await linksError.getByRole("button", { name: "Retry" }).press("Enter");
		await expectBrowser(selection.getByText("No linked objects.")).toBeVisible();
		expect(await selection.locator(".gx-sel-section-head", { hasText: "Links" }).evaluate(el => el === document.activeElement)).toBe(true);
		await expectBrowser(linksError).not.toBeVisible();
		expect(heathrowLinkRequests).toBe(2);
		const staleResponse = page.waitForResponse((response) => response.url().includes("/OSL/links/departing_flights"));
		releaseLinks();
		await (await staleResponse).finished();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		await expectBrowser(selection.getByText("No linked objects.")).toBeVisible();
		expect(await selection.getByText("Stale flight").count()).toBe(0);
		await expectBrowser(selection.getByText("No enhancements on this object.")).not.toBeVisible();
		const enhancements = selection.locator(".gx-sel-section-head", { hasText: "Enhancements" });
		const appearance = selection.locator(".gx-sel-section-head", { hasText: "Appearance" });
		for (const header of [enhancements, appearance]) {
			expect(await header.evaluate(el => ({ padding: getComputedStyle(el).paddingLeft, height: el.getBoundingClientRect().height }))).toEqual({ padding: "7px", height: 34 });
		}
		await enhancements.press("Enter");
		expect(await enhancements.evaluate(el => getComputedStyle(el).paddingLeft)).toBe("10px");
		await expectBrowser(selection.getByText("No enhancements on this object.")).toBeVisible();

		const actions = selection.locator(".gx-actions-btn");
		await actions.click();
		const addToGraph = page.getByRole("menuitem", { name: "Add to graph" });
		await expectBrowser(addToGraph).toBeVisible();
		await addToGraph.focus();
		await escapeEnterClick(addToGraph);
		await addToGraph.waitFor({ state: "detached" });
		expect(page.url()).toContain("/workspace/gaiaHomeApp");
		await actions.click();
		await addToGraph.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		await addToGraph.waitFor({ state: "detached" });
		expect(await selection.locator(".gx-sel-section-head", { hasText: "Links" }).evaluate((el) => el === document.activeElement)).toBe(true);
		const basemapBar = page.locator(".gx-basemap-current");
		await basemapBar.click();
		const satellite = page.getByRole("menuitem", { name: "Google satellite", exact: true });
		await expectBrowser(satellite).toBeVisible();
		await satellite.focus();
		await escapeEnterClick(satellite);
		await satellite.waitFor({ state: "detached" });
		await expectBrowser(basemapBar).toContainText("Esri Dark Gray");
		await basemapBar.click();
		await satellite.press("Enter");
		await satellite.waitFor({ state: "detached" });
		await expectBrowser(basemapBar).toContainText("Google satellite");
		expect(await basemapBar.evaluate((el) => el === document.activeElement)).toBe(true);
		await basemapBar.click();
		await page.getByRole("menuitem", { name: "Esri Dark Gray", exact: true }).click();
		await satellite.waitFor({ state: "detached" });
		await basemapBar.click();
		await satellite.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Shift+Tab");
		await satellite.waitFor({ state: "detached" });
		expect(await page.getByRole("button", { name: /^(Expand|Collapse) annotations$/ }).evaluate((el) => el === document.activeElement)).toBe(true);
		await selection.getByRole("button", { name: "Close selection" }).click();
		await expectBrowser(selection).not.toBeVisible();
		expect(await selectionRail.getAttribute("aria-pressed")).toBe("false");
		expect(await selectionRail.evaluate((button) => button === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await expectBrowser(selection.getByText("Select objects on the map to get started")).toBeVisible();
		expect(await selectionRail.getAttribute("aria-pressed")).toBe("true");
		await expectBrowser(selection.getByRole("button", { name: "Actions" })).not.toBeVisible();
		await page.locator(".gx-tree-child", { hasText: "London Heathrow" }).click();
		await expectBrowser(selection.locator(".gx-sel-title")).toHaveText("London Heathrow");
		await expectBrowser(selection.getByText("Select objects on the map to get started")).not.toBeVisible();

		const emptyPage = await createPage();
		await emptyPage.route("**/api/v2/ontologies/fossantir/objectTypes?pageSize=500", (route) => route.fulfill({ json: { data: [] } }));
		await emptyPage.goto(`http://127.0.0.1:${server.port}/workspace/gaiaHomeApp`);
		await expectBrowser(emptyPage.getByText("No layers yet", { exact: true })).toBeVisible();
		await expectBrowser(emptyPage.getByText("Connected", { exact: true })).toBeVisible();
		await expectBrowser(emptyPage.getByText("Add layer", { exact: true }).first()).toBeVisible();
		await emptyPage.getByRole("button", { name: "Map legend", exact: true }).click();
		await expectBrowser(emptyPage.getByText("No object layers to show", { exact: true })).toBeVisible();
		await emptyPage.keyboard.press("Escape");
		await emptyPage.getByRole("navigation", { name: "Map panels" }).getByRole("button", { name: "Object list" }).click();
		const emptyList = emptyPage.getByRole("complementary", { name: "Object list" });
		await expectBrowser(emptyList.getByText("No objects in the current map selection.")).toBeVisible();
		await emptyList.getByRole("button", { name: "Close object list" }).click();
		const emptySelection = emptyPage.getByRole("complementary", { name: "Selection", exact: true });
		await expectBrowser(emptySelection).not.toBeVisible();
		await emptyPage.getByRole("navigation", { name: "Map panels" }).getByRole("button", { name: "Selection", exact: true }).click();
		await expectBrowser(emptySelection.getByText("Select objects on the map to get started")).toBeVisible();
		await emptySelection.getByRole("button", { name: "Close selection" }).press("Enter");
		await expectBrowser(emptySelection).not.toBeVisible();
		expect(await emptyPage.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Selection");
		const partialPage = await createPage();
		let attempts = 0;
		await partialPage.route("**/api/v2/ontologies/fossantir/objects/airports?pageSize=500", (route) => {
			attempts++;
			return attempts === 1 ? route.fulfill({ status: 503, json: {} }) : route.continue();
		});
		await partialPage.goto(`http://127.0.0.1:${server.port}/workspace/gaiaHomeApp`);
		const partialError = partialPage.getByRole("alert");
		await expectBrowser(partialError).toContainText("Airport could not be loaded.");
		await expectBrowser(partialPage.getByText("Degraded", { exact: true })).toBeVisible();
		await expectBrowser(partialPage.getByText("No layers yet", { exact: true })).not.toBeVisible();
		await partialPage.getByRole("navigation", { name: "Map panels" }).getByRole("button", { name: "Object list" }).click();
		await expectBrowser(partialPage.getByRole("complementary", { name: "Object list" }).getByText("Objects are unavailable. Retry loading map layers.")).toBeVisible();
		await partialError.getByRole("button", { name: "Retry" }).press("Enter");
		await expectBrowser(partialPage.getByRole("button", { name: "Expand Airport" })).toBeVisible();
		expect(await partialPage.getByRole("textbox", { name: "Search this map", exact: true }).evaluate(el => el === document.activeElement)).toBe(true);
		await expectBrowser(partialPage.getByText("Connected", { exact: true })).toBeVisible();
		expect(attempts).toBe(2);
		await partialPage.close();
		const preservePage = await createPage();
		let extraAttempts = 0;
		let finishRetry = () => {};
		const retryGate = new Promise<void>((resolve) => {
			finishRetry = resolve;
		});
		await preservePage.route("**/api/v2/ontologies/fossantir/objectTypes?pageSize=500", (route) => route.fulfill({ json: { data: [
			{ apiName: "airports", displayName: "Airport", primaryKey: "code", titleProperty: "name", properties: {} },
			{ apiName: "extra", displayName: "Extra", primaryKey: "id", properties: {} },
		] } }));
		await preservePage.route("**/api/v2/ontologies/fossantir/objects/extra?pageSize=500", (route) => {
			extraAttempts++;
			if (extraAttempts === 1) return route.fulfill({ status: 503, json: {} });
			return retryGate.then(() => route.fulfill({ json: { data: [] } }));
		});
		await preservePage.goto(`http://127.0.0.1:${server.port}/workspace/gaiaHomeApp`);
		await expectBrowser(preservePage.getByRole("alert")).toContainText("Extra could not be loaded.");
		await preservePage.getByRole("button", { name: "Show Airport" }).click();
		await preservePage.getByRole("button", { name: "Hide Airport" }).click();
		await preservePage.getByRole("alert").getByRole("button", { name: "Retry" }).click();
		await expectBrowser(preservePage.getByText("Loading", { exact: true })).toBeVisible();
		await expectBrowser(preservePage.getByRole("button", { name: "Show Airport" })).toBeVisible();
		finishRetry();
		await expectBrowser(preservePage.getByText("Connected", { exact: true })).toBeVisible();
		await expectBrowser(preservePage.getByRole("button", { name: "Show Airport" })).toBeVisible();
		expect(extraAttempts).toBe(2);
		await preservePage.close();
		const boardPage = await createPage();
		await holdShellPoll(boardPage);
		let boardTypeRequests = 0;
		let boardRequests = 0;
		let finishBoardTypes = () => {};
		const boardTypeGate = new Promise<void>((resolve) => { finishBoardTypes = resolve; });
		await boardPage.route("**/api/v2/ontologies/fossantir/objectTypes?pageSize=500", (route) => {
			boardTypeRequests++;
			if (boardTypeRequests === 1) return route.fulfill({ status: 503, json: {} });
			return boardTypeGate.then(() => route.continue());
		});
		await boardPage.route("**/gotham/api/v1/boards", async (route) => {
			boardRequests++;
			return route.fulfill({ json: { data: [{ id: "b1", name: "Airport board", cards: [{ id: "1", title: "Inspect airport", type: "airports", pk: "OSL", stage: "intake", priority: 1, checks: [false] }] }] } });
		});
		await boardPage.goto(`http://127.0.0.1:${server.port}/workspace/gaiaHomeApp?mode=globe&side=board`);
		const board = boardPage.getByRole("complementary", { name: "Board" });
		await expectBrowser(board.getByRole("alert")).toContainText("Could not load object types.");
		await expectBrowser(board.getByText("Inspect airport", { exact: true })).toBeVisible();
		const boardRequestsBeforeRetry = boardRequests;
		await board.getByRole("alert").getByRole("button", { name: "Retry" }).press("Enter");
		await expectBrowser(board.getByRole("status").filter({ hasText: "Loading object types" })).toBeVisible();
		await expectBrowser(board.getByText("Inspect airport", { exact: true })).toBeVisible();
		finishBoardTypes();
		await expectBrowser(board.getByRole("status").filter({ hasText: "Loading object types" })).not.toBeVisible();
		expect(await board.getByRole("textbox", { name: "Search cards" }).evaluate((input) => input === document.activeElement)).toBe(true);
		await expectBrowser(board.locator(".gx-bp-board-name")).toContainText("Airport board");
		await expectBrowser(board.locator(".gx-bp-card-sub")).toContainText("Airport");
		expect(boardTypeRequests).toBe(2);
		expect(boardRequestsBeforeRetry).toBeGreaterThanOrEqual(1);
		expect(boardRequests - boardRequestsBeforeRetry).toBe(0);
		await board.getByRole("textbox", { name: "Search cards" }).fill("No match");
		await expectBrowser(board.getByText("No cards match the current filters.")).toBeVisible();
		await board.getByRole("button", { name: "Clear filters" }).press("Enter");
		await expectBrowser(board.getByText("Inspect airport", { exact: true })).toBeVisible();
		expect(await board.getByRole("textbox", { name: "Search cards" }).evaluate((input) => input === document.activeElement)).toBe(true);
		await boardPage.close();
		const emptyBoardPage = await createPage();
		let releaseEmptyBoard = () => {};
		const emptyBoardGate = new Promise<void>((resolve) => { releaseEmptyBoard = resolve; });
		let emptyTypeRequests = 0;
		await emptyBoardPage.route("**/api/v2/ontologies/fossantir/objectTypes?pageSize=500", (route) => {
			emptyTypeRequests++;
			return emptyTypeRequests === 1 ? route.fulfill({ status: 503, json: {} }) : route.continue();
		});
		await emptyBoardPage.route("**/gotham/api/v1/boards", async (route) => {
			await emptyBoardGate;
			return route.fulfill({ json: { data: [{ id: "empty-board", name: "Empty board", cards: [] }] } });
		});
		await emptyBoardPage.goto(`http://127.0.0.1:${server.port}/workspace/gaiaHomeApp?mode=globe&side=board`);
		const emptyBoard = emptyBoardPage.getByRole("complementary", { name: "Board" });
		try {
			await expectBrowser(emptyBoard.getByRole("alert")).toContainText("Could not load object types.");
			expect(await emptyBoard.getByRole("button", { name: "Retry" }).isEnabled()).toBe(true);
			await emptyBoard.getByRole("button", { name: "Retry" }).click();
			await expectBrowser(emptyBoard.getByRole("alert")).not.toBeVisible();
			expect(emptyTypeRequests).toBe(2);
			await expectBrowser(emptyBoard.getByText("Loading board", { exact: true })).toBeVisible();
			await expectBrowser(emptyBoard.getByText("No cards in this board.")).not.toBeVisible();
		} finally {
			releaseEmptyBoard();
		}
		await expectBrowser(emptyBoard.getByText("No cards in this board.")).toBeVisible();
		await expectBrowser(emptyBoard.getByText("Loading board", { exact: true })).not.toBeVisible();
		await emptyBoard.getByRole("textbox", { name: "Search cards" }).fill("No match");
		await expectBrowser(emptyBoard.getByText("No cards in this board.")).toBeVisible();
		await expectBrowser(emptyBoard.getByText("No cards match the current filters.")).not.toBeVisible();
		await emptyBoardPage.close();
		const livePage = await createPage();
		await livePage.route("**/gotham/api/live/sources", (route) => route.fulfill({ json: { data: [{ id: "test-feed", name: "Civilian feed", kind: "geojson", color: "#32a467", icon: "map-marker", refreshSeconds: 60 }] } }));
		await livePage.route("**/gotham/api/live/sources/test-feed/data*", (route) => route.fulfill({ json: { id: "test-feed", kind: "geojson", fetchedAt: "2025-01-01T00:00:00Z", features: [{ id: "point-123", name: "Live object", source: "test-feed", geometry: { type: "Point", coordinates: [5, 50] }, props: { speed: 12 } }] } }));
		await livePage.goto(`http://127.0.0.1:${server.port}/workspace/gaiaHomeApp?source=test-feed`);
		const liveMarker = livePage.locator(".gx-live-point");
		await expectBrowser(liveMarker).toBeVisible();
		const markerBox = await liveMarker.boundingBox();
		if (!markerBox) throw new Error("Live marker has no bounding box");
		await livePage.mouse.click(markerBox.x + markerBox.width / 2, markerBox.y + markerBox.height / 2);
		const liveSelection = livePage.getByRole("complementary", { name: "Selection" });
		await expectBrowser(liveSelection.locator(".gx-sel-title")).toHaveText("Live object");
		await expectBrowser(liveSelection.getByText("Civilian feed", { exact: true })).toBeVisible();
		expect(await liveSelection.getByRole("button", { name: "Pan to selection" }).isEnabled()).toBe(true);
		expect(await liveSelection.getByRole("button", { name: "Zoom to selection" }).isEnabled()).toBe(true);
		await liveSelection.getByRole("button", { name: "Hide layer" }).click();
		await expectBrowser(liveSelection.getByRole("button", { name: "Show layer" })).toBeVisible();
		await liveSelection.getByRole("button", { name: "Show layer" }).click();
		await expectBrowser(liveSelection.getByRole("button", { name: "Hide layer" })).toBeVisible();
		await liveSelection.getByRole("button", { name: "Actions" }).click();
		await expectBrowser(livePage.getByRole("menuitem", { name: "Center on map" })).toBeVisible();
		expect(await livePage.getByRole("menuitem", { name: "Add to graph" }).count()).toBe(0);
		await livePage.close();
		const shared = await emptyPage.evaluate(async () => {
			const path = "/api-test.js";
			const api = await import(path);
			const tolerant = api.linkTypes("shared");
			const strict = api.linkTypes("shared", true);
			const [a, b] = await Promise.allSettled([tolerant, strict]);
			const retried = await api.linkTypes("shared", true);
			return { tolerant: a.status === "fulfilled" ? a.value : null, strict: b.status, retried };
		});
		expect(shared.tolerant).toEqual([]);
		expect(shared.strict).toBe("rejected");
		expect(shared.retried).toEqual([{ apiName: "related" }]);
		expect(sharedLinkRequests).toBe(2);
		await emptyPage.close();
	} finally {
		releaseLinks();
		await browser.close();
		server.stop(true);
	}
}, 1_700_000);
