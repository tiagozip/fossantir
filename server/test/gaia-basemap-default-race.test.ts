import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("delayed basemap defaults do not replace saved or manually chosen map styles", async () => {
	const build = await Bun.build({
		entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
		plugins: [{ name: "omit-map", setup(builder) {
			builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "map", namespace: "fixture" }));
			builder.onLoad({ filter: /^map$/, namespace: "fixture" }, () => ({ contents: 'import React from "react"; export const MapView = ({onClick, overlay}) => <div>{overlay?.({width:800,height:600,project:(x,y)=>[x,y],unproject:(x,y)=>[x,y]})}<button onClick={() => onClick([1,2], {})}>Place fixture point</button></div>;', loader: "jsx" }));
		} }],
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find(item => item.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing bundle");
	const browser = await chromium.launch();
	try {
		for (const scenario of ["saved", "manual", "untouched", "new", "first-save", "discard"] as const) {
			const context = await browser.newContext();
			const page = await context.newPage();
			let release: (() => void) | undefined;
			const settings = new Promise<void>(resolve => { release = resolve; });
			await page.route("**/*", async route => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div><script src="/app.js"></script>' });
				if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
				if (path === "/gotham/api/settings") {
					await settings;
					return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
				}
				if (path === "/gotham/api/v1/maps" && route.request().method() === "POST") return route.fulfill({ json: { ...route.request().postDataJSON(), id: "source" } });
				if (path === "/gotham/api/v1/maps/source") return route.fulfill({ json: { id: "source", title: "Saved map", basemap: "hybrid", annotations: [] } });
				return route.fulfill({ json: { data: [] } });
			});
			try {
				await page.goto(`http://localhost/workspace/gaiaHomeApp?mode=map${scenario === "saved" ? "&map=source" : ""}`, { waitUntil: "domcontentloaded" });
				const current = page.locator(".gx-basemap-current");
				await current.waitFor();
				if (scenario === "saved") await page.waitForFunction(() => document.querySelector(".gx-basemap-current")?.textContent?.includes("Google hybrid"));
				if (scenario === "manual" || scenario === "new") {
					await current.click();
					await page.getByRole("menuitem", { name: "Esri World Imagery", exact: true }).click();
				}
				if (scenario === "new") {
					await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
					await page.waitForFunction(() => document.querySelector(".gx-basemap-current")?.textContent?.includes("Google satellite"));
				}
				if (scenario === "first-save") {
					const saved = page.waitForResponse(response => response.url().endsWith("/gotham/api/v1/maps") && response.request().method() === "POST");
					await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
					expect((await saved).request().postDataJSON().basemap).toBe("imagery");
					await page.waitForURL(url => url.searchParams.get("map") === "source");
				}
				if (scenario === "discard") {
					await page.getByRole("button", { name: "Draw point", exact: true }).click();
					await page.getByRole("button", { name: "Place fixture point", exact: true }).click();
					await page.getByText("Annotations (1)", { exact: true }).waitFor();
					await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
					await page.getByRole("button", { name: "Discard changes", exact: true }).waitFor();
				}
				const loaded = page.waitForResponse(response => response.url().endsWith("/gotham/api/settings"));
				release?.();
				await loaded;
				await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
				if (scenario === "discard") {
					await page.waitForFunction(() => document.querySelector(".gx-basemap-current")?.textContent?.includes("Esri Dark Gray"));
					await page.getByRole("button", { name: "Discard changes", exact: true }).click();
					await page.getByText("Annotations (0)", { exact: true }).waitFor();
				}
				const expected = { saved: "Google hybrid", manual: "Esri World Imagery", untouched: "Esri Dark Gray", new: "Esri Dark Gray", "first-save": "Google satellite", discard: "Esri Dark Gray" } as const;
				expect(await current.innerText()).toBe(expected[scenario]);
				await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
				await page.waitForFunction(() => document.querySelector(".gx-basemap-current")?.textContent?.includes("Esri Dark Gray"));
				expect(await current.innerText()).toBe("Esri Dark Gray");
			} finally { release?.(); await context.close(); }
		}
	} finally { await browser.close(); }
}, 240_000);
