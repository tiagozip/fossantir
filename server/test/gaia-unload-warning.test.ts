import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Gaia warns before reload while map changes or an unconfirmed create remain", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" }, plugins: [{ name: "map-fixture", setup(builder) {
		builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "map", namespace: "fixture" }));
		builder.onLoad({ filter: /^map$/, namespace: "fixture" }, () => ({ loader: "jsx", contents: `import React from "react"; export const MapView = ({children,overlay}) => { const p={width:600,height:400,zoom:5,pitch:0,project:(x,y)=>[300+x*10,200-y*10],unproject:(x,y)=>[(x-300)/10,(200-y)/10]}; return <div className="gx-map"><svg className="gx-map-overlay" width="600" height="400">{children(p)}</svg>{overlay?.(p)}</div> };` }));
	} }] });
	expect(build.success).toBe(true);
	const js = await build.outputs.find(item => item.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing bundle");
	let saved: Record<string, unknown> | undefined;
	let release: (() => void) | undefined;
	let arrived: (() => void) | undefined;
	let hold = false;
	let failCopy = false;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
		await page.route("**/*", async route => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div><script src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path === "/gotham/api/v1/maps/source") {
				if (request.method() === "PUT") { saved = request.postDataJSON(); if (hold) await new Promise<void>(resolve => { release = resolve; arrived?.(); }); }
				return route.fulfill({ json: { id: "source", title: "Map", annotations: [{ id: "a", kind: "point", coords: [[0, 0]], label: "Point 1", color: "orange" }], ...saved } });
			}
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "ports", displayName: "Port", pluralDisplayName: "Ports", primaryKey: "id", titleProperty: "name", properties: { geometry: { dataType: { type: "geopoint" } } } }] } });
			if (path.endsWith("/objects/ports")) return route.fulfill({ json: { data: [] } });
			if (path === "/gotham/api/v1/maps" && request.method() === "POST" && failCopy) return route.fulfill({ status: 503, json: {} });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?map=source", { waitUntil: "domcontentloaded" });
		await page.getByRole("button", { name: "Expand annotations" }).click();
		const warns = () => page.evaluate(() => { const event = new Event("beforeunload", { cancelable: true }); dispatchEvent(event); return event.defaultPrevented; });
		expect(await warns()).toBe(false);
		const layerMenu = page.getByRole("button", { name: "More actions for Ports" });
		await layerMenu.click();
		await page.getByRole("menuitem", { name: "Lock layer" }).click();
		expect(await warns()).toBe(true);
		await page.getByRole("button", { name: "Unlock Port" }).click();
		expect(await warns()).toBe(false);
		await page.getByRole("button", { name: "Delete Point 1" }).click();
		expect(await warns()).toBe(true);
		await page.getByRole("button", { name: "Undo", exact: true }).click();
		expect(await warns()).toBe(false);
		hold = true;
		const pending = new Promise<void>(resolve => { arrived = resolve; });
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await pending;
		expect(await warns()).toBe(true);
		release?.();
		await page.waitForFunction(() => !document.body.textContent?.includes("Saving map"));
		expect(await warns()).toBe(false);
		failCopy = true;
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save-as" })));
		await page.getByRole("alert").filter({ hasText: "Could not confirm the map was saved" }).waitFor();
		expect(await warns()).toBe(true);
	} finally { release?.(); await browser.close(); }
}, 240_000);
