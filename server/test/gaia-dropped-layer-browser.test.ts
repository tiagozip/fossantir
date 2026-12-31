import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");
const timestamp = "2026-01-10T12:00:00Z";
const origin = "http://localhost";
const mapPath = "/workspace/gaiaHomeApp";
const mapsApi = "/gotham/api/v1/maps";
const city = (name: string, lon: number, lat: number) => ({ __apiName: "cities", __primaryKey: name, name, lon, lat });
const paris = city("Paris", 2.3522, 48.8566);
const boulogne = city("Boulogne-Billancourt", 2.2399, 48.8397);
const versailles = city("Versailles", 2.1301, 48.8014);
const cities = [paris, boulogne, versailles];

test("manual drops create one dated layer, with independent membership, visibility and persistence", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" }, plugins: [{ name: "fixture-projector", setup(builder) {
		builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "canvas", namespace: "fixture" }));
		builder.onLoad({ filter: /^canvas$/, namespace: "fixture" }, () => ({ contents: 'export const MapView = ({ view, children }) => <svg className="gx-map-overlay" width="800" height="600">{children({ project: (lon, lat) => [400 + (lon - view.lon) * 30, 300 - (lat - view.lat) * 30], width: 800, height: 600, zoom: view.zoom, pitch: 0 })}</svg>;', loader: "tsx" }));
	} }] });
	expect(build.success).toBe(true);
	const js = await build.outputs.find(output => output.path.endsWith(".js"))?.text();
	const css = await build.outputs.find(output => output.path.endsWith(".css"))?.text();
	if (!js || !css) throw new Error("Missing browser build outputs");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: "UTC", locale: "en-US" });
		page.setDefaultTimeout(30_000);
		await page.clock.setFixedTime(new Date(timestamp));
		await page.addInitScript(() => localStorage.setItem("gotham.earth3d", "off"));
		const errors: string[] = [];
		page.on("pageerror", error => errors.push(error.message));
		let saved: Record<string, unknown> | undefined;
		await page.route("**/*", async route => {
			const { origin: requestOrigin, pathname: path } = new URL(route.request().url());
			if (requestOrigin !== origin) return route.abort();
			if (path === mapPath) return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "cities", displayName: "City", pluralDisplayName: "Cities", primaryKey: "name", titleProperty: "name", properties: {} }] } });
			if (path.endsWith("/objects/cities")) return route.fulfill({ json: { data: [paris, boulogne] } });
			const object = cities.find(item => path.endsWith(`/objects/cities/${item.name}`));
			if (object) return route.fulfill({ json: object });
			if (path === mapsApi && route.request().method() === "POST") {
				saved = { ...route.request().postDataJSON(), id: "civil-cities", createdAt: timestamp, updatedAt: timestamp };
				return route.fulfill({ json: saved });
			}
			if (path === `${mapsApi}/civil-cities` && route.request().method() === "GET") return saved ? route.fulfill({ json: saved }) : route.fulfill({ status: 404 });
			if (route.request().resourceType() === "script") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}${mapPath}`, { waitUntil: "domcontentloaded" });

		const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
		const droppedToggle = button(/^(Show|Hide) Dropped Object Layer /);
		const droppedRow = page.locator(".gx-tree-row", { has: droppedToggle });
		const droppedGroup = droppedRow.locator("..");
		const droppedChildren = droppedGroup.locator(".gx-tree-child .gx-tree-label");
		const include = button("Include duplicates");
		const exclude = button("Exclude duplicates");
		const notice = page.getByText("That object is already on the map.", { exact: true });
		const drop = (...names: string[]) => page.locator(".gx-map-area").evaluate((area, names) => {
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", names.map(name => new URL(`/workspace/dossier?object=cities/${name}`, location.origin).href).join("\r\n"));
			area.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
		}, names);
		const expectMarkers = (names: string[]) => page.waitForFunction(expected => {
			const markers = [...document.querySelectorAll(".gx-map-overlay .gx-marker")];
			return markers.length === expected.length && markers.map(marker => marker.querySelector("text")?.textContent).sort().join(",") === expected.join(",");
		}, [...names].sort());

		await button("Show City").waitFor();
		expect(await droppedRow.count()).toBe(0);
		await drop("Versailles", "Paris", "Versailles");
		await include.waitFor();
		await notice.waitFor();
		const name = "Dropped Object Layer 1/10/2026 12:00:00 PM";
		await button(`Hide ${name}`).waitFor();
		const centerDropped = async () => {
			await button(`More actions for ${name}`).click();
			await page.getByRole("menuitem", { name: "Center map on layer", exact: true }).press("Enter");
		};
		await button(`Expand ${name}`).click();
		expect(await droppedChildren.allTextContents()).toEqual(["Versailles"]);
		await expectMarkers(["Versailles"]);
		await exclude.click();
		await notice.waitFor({ state: "detached" });
		expect(await droppedChildren.allTextContents()).toEqual(["Versailles"]);
		await button("Show City").waitFor();

		await drop("Paris");
		await include.click();
		await notice.waitFor({ state: "detached" });
		expect((await droppedChildren.allTextContents()).sort()).toEqual(["Paris", "Versailles"]);
		expect(await droppedToggle.count()).toBe(1);
		await button("Expand City").click();
		const catalogGroup = page.locator(".gx-tree-row", { has: button("Collapse City") }).locator("..");
		const catalogChildren = catalogGroup.locator(".gx-tree-child .gx-tree-label");
		expect((await catalogChildren.allTextContents()).sort()).toEqual(["Boulogne-Billancourt", "Paris"]);
		const selectionLayer = page.getByRole("complementary", { name: "Selection", exact: true }).locator("dt", { hasText: /^Layer$/ }).locator("+ dd");
		const highlighted = page.locator(".gx-tree-child.gx-current");
		for (const [group, label] of [[catalogGroup, "Cities"], [droppedGroup, name]] as const) {
			const row = group.getByRole("button", { name: "Paris", exact: true });
			await row.click();
			await selectionLayer.filter({ hasText: label }).waitFor();
			expect(await selectionLayer.innerText()).toBe(label);
			expect(await highlighted.count()).toBe(1);
			expect(await row.evaluate(node => node.classList.contains("gx-current"))).toBe(true);
		}
		await centerDropped();
		await expectMarkers(["Paris", "Versailles"]);
		await button("Show City").click();
		await expectMarkers(["Boulogne-Billancourt", "Paris", "Versailles"]);
		await button(`Hide ${name}`).click();
		await expectMarkers(["Boulogne-Billancourt", "Paris"]);
		await button(`Show ${name}`).click();
		await button("Hide City").click();
		await expectMarkers(["Paris", "Versailles"]);

		await drop("Versailles", "Versailles");
		await notice.waitFor();
		expect(await include.count()).toBe(0);
		expect(await exclude.count()).toBe(0);
		expect((await droppedChildren.allTextContents()).sort()).toEqual(["Paris", "Versailles"]);
		await notice.waitFor({ state: "detached", timeout: 15_000 });
		await centerDropped();
		await expectMarkers(["Paris", "Versailles"]);
		await button(`Hide ${name}`).click();
		await expectMarkers([]);

		const write = page.waitForResponse(res => new URL(res.url()).pathname === mapsApi && res.request().method() === "POST" && res.ok());
		await page.keyboard.press("Control+s");
		await write;
		expect(saved?.droppedLayer).toEqual({ name, visible: false, members: [{ type: "cities", pk: "Versailles" }, { type: "cities", pk: "Paris" }] });
		await page.goto(`${origin}${mapPath}?map=civil-cities`, { waitUntil: "domcontentloaded" });
		await button(`Expand ${name}`).press("Enter");
		await droppedGroup.getByRole("button", { name: "Versailles", exact: true }).waitFor();
		expect((await droppedChildren.allTextContents()).sort()).toEqual(["Paris", "Versailles"]);
		await button(`Show ${name}`).waitFor();
		await button("Show City").waitFor();
		await expectMarkers([]);
		await button(`Show ${name}`).click();
		await expectMarkers(["Paris", "Versailles"]);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
