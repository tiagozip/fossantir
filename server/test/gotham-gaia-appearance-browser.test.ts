import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

const root = join(import.meta.dir, "../..");
const workspace = "/workspace/gaiaHomeApp";
const mapPath = "/gotham/api/v1/maps/appearance-map";
const layer = { type: "airports", visible: true };
const objects = [
	{ __apiName: "airports", __primaryKey: "AMS", name: "Amsterdam", code: "AMS", location: { latitude: 50, longitude: 4 } },
	{ __apiName: "airports", __primaryKey: "BRU", name: "Brussels", code: "BRU", lat: 50, lon: 6 },
];
const cubeSelector = '[data-gaia-symbol="cube"]';
const labelSelector = "[data-gaia-layer-label]";

const expectLabels = async (page: Page) => {
	await page.waitForFunction(
		({ selector, codes }) => [...document.querySelectorAll(selector)].map((node) => node.textContent?.trim()).sort().join(",") === codes,
		{ selector: labelSelector, codes: objects.map((object) => object.code).sort().join(",") },
	);
};

const expectCubes = async (page: Page) => {
	await page.waitForFunction(({ selector, count }) => document.querySelectorAll(selector).length === count, { selector: cubeSelector, count: objects.length });
	const geometry = await page.locator(cubeSelector).evaluateAll((markers) => markers.map((marker) => {
		if (!(marker instanceof SVGPathElement)) return { tag: marker.localName };
		const { width, height } = marker.getBBox();
		return { tag: marker.localName, width, height };
	}));
	expect(geometry).toEqual(objects.map(() => ({ tag: "path", width: 24, height: 24 })));
};

test("Gaia Selection appearance styles both point renderers and survives saving and reopening a map", async () => {
	const build = await Bun.build({
		entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
		plugins: [{ name: "svg-map-without-webgl", setup(builder) {
			builder.onLoad({ filter: /\/web\/gotham\/map-view\.tsx$/ }, async ({ path }) => ({
				contents: (await Bun.file(path).text()).replace("<div ref={box} className=", "<div className="), loader: "tsx",
			}));
		} }],
	});
	expect(build.success).toBe(true);
	const script = build.outputs.find((output) => output.path.endsWith(".js"));
	const stylesheet = build.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !stylesheet) throw new Error("The Gaia bundle did not emit JavaScript and CSS.");
	const js = await script.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await stylesheet.text()}`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		page.setDefaultTimeout(30000);
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		const identity = { id: "appearance-map", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
		const legacy = { ...identity, title: "Airport map", annotations: [], layers: [layer] };
		let savedMap = legacy;
		await page.route("**/*", (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === mapPath && route.request().method() === "PUT") {
				savedMap = { ...route.request().postDataJSON(), ...identity };
				return route.fulfill({ json: savedMap });
			}
			if (url.pathname === mapPath && route.request().method() === "GET") return route.fulfill({ json: savedMap });
			if (url.pathname === workspace) return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (url.pathname.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"), "utf8") });
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({
				json: { data: [{
					apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "code", titleProperty: "name",
					properties: {
						name: { displayName: "Name", dataType: { type: "string" } },
						code: { displayName: "Airport code", dataType: { type: "string" } },
						location: { displayName: "Location", dataType: { type: "geopoint" } },
					},
				}] },
			});
			if (url.pathname.endsWith("/objects/airports")) return route.fulfill({ json: { data: objects } });
			if (route.request().resourceType() === "script" || url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});

		const selection = page.getByRole("complementary", { name: "Selection", exact: true });
		const openAppearance = async (name: string) => {
			const expand = page.getByRole("button", { name: "Expand Airport", exact: true });
			await expand.click();
			await page.locator(".gx-tree-child").filter({ hasText: name }).click();
			await selection.getByRole("button", { name: "Appearance", exact: true }).click();
		};
		const symbol = selection.getByLabel("Symbol", { exact: true });
		const size = selection.getByLabel("Size", { exact: true });
		const propertyLabel = selection.getByRole("checkbox", { name: "Airport code", exact: true });
		await page.goto(`http://localhost${workspace}?map=${legacy.id}`);
		await page.getByRole("button", { name: "Hide Airport", exact: true }).waitFor().catch(async (error) => {
			throw new Error(`${error}\n${(await page.locator("body").innerText()).slice(0, 2000)}\n${errors.join("\n")}`);
		});
		await openAppearance("Amsterdam");
		expect(await page.locator(cubeSelector).count()).toBe(0);
		expect(await page.locator(labelSelector).count()).toBe(0);
		expect(await symbol.inputValue()).toBe("default");
		expect(await size.inputValue()).toBe("");
		expect(await propertyLabel.isChecked()).toBe(false);

		await symbol.selectOption("cube");
		await size.selectOption("24");
		await propertyLabel.press("Space");
		await expectCubes(page);
		await expectLabels(page);

		const [saved] = await Promise.all([
			page.waitForResponse((response) => new URL(response.url()).pathname === mapPath && response.request().method() === "PUT"),
			page.keyboard.press("Control+s"),
		]);
		expect(saved.ok()).toBe(true);
		expect(saved.request().postDataJSON().layers).toEqual([{ ...layer, appearance: { symbol: "cube", size: 24, labels: ["code"] } }]);

		const savedBody = await saved.json();
		const [reopened] = await Promise.all([
			page.waitForResponse((response) => new URL(response.url()).pathname === mapPath && response.request().method() === "GET"),
			page.reload(),
		]);
		expect(await reopened.json()).toEqual(savedBody);
		await expectCubes(page);
		await expectLabels(page);
		await openAppearance("Brussels");
		expect(await symbol.inputValue()).toBe("cube");
		expect(await size.inputValue()).toBe("24");
		expect(await propertyLabel.isChecked()).toBe(true);
		await size.selectOption("");
		expect(await size.inputValue()).toBe("");
		await page.waitForFunction((selector) => [...document.querySelectorAll(selector)].length === 2 && [...document.querySelectorAll(selector)].every((node) => node instanceof SVGPathElement && node.getBBox().width !== 24), cubeSelector);
		await propertyLabel.press("Space");
		await page.waitForFunction((selector) => document.querySelectorAll(selector).length === 0, labelSelector);
		await symbol.selectOption("square");
		await page.waitForFunction(() => document.querySelectorAll('[data-gaia-symbol="square"]').length === 2);
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.getByRole("button", { name: "Keep editing", exact: true }).click();
		expect(await symbol.inputValue()).toBe("square");
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.getByRole("button", { name: "Discard changes", exact: true }).click();
		expect(new URL(page.url()).searchParams.has("map")).toBe(false);
		expect(await page.locator("[data-gaia-symbol]").count()).toBe(0);
		await page.getByRole("button", { name: "Show Airport", exact: true }).click();
		const airportCaret = page.getByRole("button", { name: /^(Expand|Collapse) Airport$/ });
		if (await airportCaret.getAttribute("aria-expanded") !== "true") await airportCaret.click();
		await page.locator(".gx-tree-child").filter({ hasText: "Amsterdam" }).click();
		const appearanceHeader = selection.getByRole("button", { name: "Appearance", exact: true });
		if (await appearanceHeader.getAttribute("aria-expanded") !== "true") await appearanceHeader.click();
		expect(await symbol.inputValue()).toBe("default");
		expect(await size.inputValue()).toBe("");
		expect(await propertyLabel.isChecked()).toBe(false);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
