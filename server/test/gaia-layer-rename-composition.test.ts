import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("layer rename leaves native and legacy input-method keys to composition", async () => {
	const build = await Bun.build({
		entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
		plugins: [{ name: "omit-map", setup(builder) {
			builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "map", namespace: "fixture" }));
			builder.onLoad({ filter: /^map$/, namespace: "fixture" }, () => ({ contents: "export const MapView = () => null;", loader: "js" }));
		} }],
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find(item => item.path.endsWith(".js"))?.text();
	const builtCss = await build.outputs.find(item => item.path.endsWith(".css"))?.text();
	if (!js || !builtCss) throw new Error("Missing bundle");
	const css = `${await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text()}\n${await Bun.file("web/gotham/gotham.css").text()}\n${builtCss}`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("**/*", async route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "ports", displayName: "Port", pluralDisplayName: "Ports", primaryKey: "code", titleProperty: "name", properties: {} }] } });
			if (path.endsWith("/objects/ports")) return route.fulfill({ json: { data: [{ __apiName: "ports", __primaryKey: "LIS", name: "Lisbon", lat: 38.7, lon: -9.1 }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?new=1", { waitUntil: "domcontentloaded" });
		await page.locator('.gx-tree-label[title="Ports (1)"]').click();
		const input = page.getByRole("textbox", { name: "Layer name for Port", exact: true });
		await input.waitFor();
		await input.fill("Harbors");
		for (const key of ["Enter", "Escape"] as const) {
			for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
				const prevented = await input.evaluate((element, detail) => {
					const event = new KeyboardEvent("keydown", { key: detail.key, bubbles: true, cancelable: true, ...detail.options });
					element.dispatchEvent(event);
					return event.defaultPrevented;
				}, { key, options });
				expect(prevented).toBe(false);
				expect(await input.isVisible()).toBe(true);
				expect(await input.inputValue()).toBe("Harbors");
			}
		}
		await input.press("Enter");
		await input.waitFor({ state: "detached" });
		await page.locator('.gx-tree-label[title="Harbors (1)"]').waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("menu", { name: "Layer actions", exact: true }).waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Rename Harbors", exact: true }).press("Enter");
		await input.waitFor();
		await input.fill("Discarded");
		await input.press("Escape");
		await input.waitFor({ state: "detached" });
		expect(await page.locator('.gx-tree-label[title="Harbors (1)"]').count()).toBe(1);
		for (const key of ["Enter", "Space"]) {
			const label = page.getByRole("button", { name: "Rename Harbors", exact: true });
			await label.focus();
			await page.keyboard.down(key);
			await page.keyboard.down(key);
			await page.keyboard.up(key);
			await input.waitFor();
			expect(await input.inputValue()).toBe("Harbors");
			await input.press("Escape");
			await input.waitFor({ state: "detached" });
			await page.keyboard.up(key);
		}
		const label = page.getByRole("button", { name: "Rename Harbors", exact: true });
		await label.hover();
		expect(await label.evaluate(element => getComputedStyle(element).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
		await label.focus();
		await page.keyboard.down("Space");
		expect(await label.evaluate(element => getComputedStyle(element).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
		await page.keyboard.up("Space");
	} finally { await browser.close(); }
}, 240_000);
