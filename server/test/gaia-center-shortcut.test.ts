import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("zero fits selected shapes or map content and leaves composition and text inputs alone", async () => {
	const build = await Bun.build({
		entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
		plugins: [{ name: "observe-map", setup(builder) {
			builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "map", namespace: "fixture" }));
			builder.onLoad({ filter: /^map$/, namespace: "fixture" }, () => ({ contents: 'import React from "react"; export const MapView = ({view}) => <output aria-label="Map camera">{JSON.stringify(view)}</output>;', loader: "jsx" }));
		} }],
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find(item => item.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("**/*", async route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div><script src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "regions", displayName: "Region", primaryKey: "id", titleProperty: "name", properties: { boundary: { dataType: { type: "geoshape" } } } }] } });
			if (path.endsWith("/objects/regions")) return route.fulfill({ json: { data: [{ __apiName: "regions", __primaryKey: "r1", name: "Test region", boundary: { type: "Polygon", coordinates: [[[28, 39], [32, 39], [32, 41], [28, 41], [28, 39]]] } }, { __apiName: "regions", __primaryKey: "p1", name: "Test point", boundary: { type: "Point", coordinates: [42, 44] } }] } });
			if (path === "/gotham/api/v1/maps/source") return route.fulfill({ json: { id: "source", title: "Saved map", view: { lon: 1, lat: 2, zoom: 4 }, annotations: [{ id: "one", kind: "point", label: "One", color: "#fff", coords: [[8, 18]] }, { id: "two", kind: "point", label: "Two", color: "#fff", coords: [[12, 22]] }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?map=source", { waitUntil: "domcontentloaded" });
		await page.getByText("Annotations (2)", { exact: true }).waitFor();
		const camera = page.getByRole("status", { name: "Map camera", exact: true });
		const before = await camera.innerText();
		const modal = await page.evaluate(() => {
			const dialog = document.createElement("div");
			dialog.setAttribute("role", "alertdialog");
			const button = document.createElement("button");
			dialog.append(button);
			document.body.append(dialog);
			const event = new KeyboardEvent("keydown", { key: "0", bubbles: true, cancelable: true });
			button.dispatchEvent(event);
			dialog.remove();
			return event.defaultPrevented;
		});
		expect(modal).toBe(false);
		expect(await camera.innerText()).toBe(before);
		const dispatch = (options: { isComposing?: boolean; keyCode?: number }) => page.evaluate(value => {
			const event = new KeyboardEvent("keydown", { key: "0", bubbles: true, cancelable: true, ...value });
			dispatchEvent(event);
			return event.defaultPrevented;
		}, options);
		expect(await dispatch({ isComposing: true })).toBe(false);
		expect(await dispatch({ keyCode: 229 })).toBe(false);
		expect(await camera.innerText()).toBe(before);
		const input = page.getByRole("textbox", { name: "Search this map", exact: true });
		await input.fill("some text");
		await input.press("0");
		expect(await input.inputValue()).toBe("some text0");
		expect(await camera.innerText()).toBe(before);
		await input.fill("");
		await input.press("Tab");
		await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
		await page.keyboard.press("0");
		await page.waitForFunction(previous => document.querySelector('[aria-label="Map camera"]')?.textContent !== previous, before);
		const fitted = JSON.parse(await camera.innerText());
		expect(fitted.lon).toBeCloseTo(10);
		expect(fitted.lat).toBeCloseTo(20);
		await page.getByRole("button", { name: "Show Region", exact: true }).click();
		await page.getByRole("button", { name: "Expand Region", exact: true }).click();
		await page.getByRole("button", { name: "Test region", exact: true }).click();
		await page.getByRole("complementary", { name: "Selection", exact: true }).waitFor();
		await page.getByRole("button", { name: "Pan to selection", exact: true }).click();
		await page.waitForFunction(() => JSON.parse(document.querySelector('[aria-label="Map camera"]')?.textContent ?? "{}").lon === 30, undefined, { timeout: 10_000 });
		expect(JSON.parse(await camera.innerText())).toEqual({ lon: 30, lat: 40, zoom: fitted.zoom });
		await page.getByRole("button", { name: "Zoom to selection", exact: true }).click();
		await page.waitForFunction((previous) => JSON.parse(document.querySelector('[aria-label="Map camera"]')?.textContent ?? "{}").zoom !== previous, fitted.zoom, { timeout: 10_000 });
		expect(JSON.parse(await camera.innerText()).lon).toBe(30);
		expect(JSON.parse(await camera.innerText()).lat).toBeCloseTo(40);
		const shapeZoom = JSON.parse(await camera.innerText()).zoom;
		await page.getByRole("button", { name: "Test point", exact: true }).click();
		await page.keyboard.press("0");
		await page.waitForFunction(() => JSON.parse(document.querySelector('[aria-label="Map camera"]')?.textContent ?? "{}").lon === 42, undefined, { timeout: 10_000 });
		expect(JSON.parse(await camera.innerText()).lat).toBe(44);
		expect(JSON.parse(await camera.innerText()).zoom).toBe(shapeZoom);
		await page.getByRole("button", { name: "Test region", exact: true }).click();
		await page.keyboard.press("0");
		await page.waitForFunction(() => JSON.parse(document.querySelector('[aria-label="Map camera"]')?.textContent ?? "{}").lon === 30, undefined, { timeout: 10_000 });
		expect(JSON.parse(await camera.innerText()).lat).toBeCloseTo(40);
		expect(JSON.parse(await camera.innerText()).zoom).toBe(shapeZoom);
	} finally { await browser.close(); }
}, 600_000);
