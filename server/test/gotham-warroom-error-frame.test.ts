import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps initial room-load failure and retry inside the compact app frame", async () => {
	const build = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const own = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham assets");
	const css = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
		await page.route("**/*", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/operation") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css + own });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: {}, defaults: {} } });
			if (path === "/gotham/api/v1/rooms") return route.fulfill({ status: 503 });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8952/workspace/operation");
		const error = page.getByRole("alert").filter({ hasText: "War Room failed to load" });
		await error.waitFor();
		const bounds = await error.boundingBox();
		if (!bounds) throw new Error("Missing load failure");
		expect(bounds.x).toBeGreaterThanOrEqual(0);
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
		await page.setViewportSize({ width: 320, height: 120 });
		const retry = error.getByRole("button", { name: "Retry", exact: true });
		const pane = page.locator(".gx-main");
		const paneBefore = await pane.evaluate((element) => ({ top: element.getBoundingClientRect().top, scroll: element.scrollTop }));
		await retry.focus();
		const action = await retry.boundingBox();
		if (!action) throw new Error("Missing Retry");
		expect(action.y).toBeGreaterThanOrEqual(32);
		expect(action.y + action.height).toBeLessThanOrEqual(120);
		expect(await page.locator(".gx-bar").evaluate((element) => element.getBoundingClientRect().top)).toBe(0);
		const scrollport = await error.evaluate((element) => ({ top: element.getBoundingClientRect().top + element.clientTop, height: element.clientHeight, scroll: element.scrollTop }));
		expect(action.y).toBeGreaterThanOrEqual(scrollport.top);
		expect(action.y + action.height).toBeLessThanOrEqual(scrollport.top + scrollport.height);
		expect(scrollport.top + scrollport.height).toBeLessThanOrEqual(120);
		expect(scrollport.scroll).toBeGreaterThan(0);
		expect(await pane.evaluate((element) => ({ top: element.getBoundingClientRect().top, scroll: element.scrollTop }))).toEqual(paneBefore);
		for (const width of [280, 480, 1280]) {
			await page.setViewportSize({ width, height: 600 });
			const resized = await error.boundingBox();
			if (!resized) throw new Error("Missing resized load failure");
			expect(resized.x).toBe(16);
			expect(resized.y).toBe(48);
			expect(resized.width).toBe(Math.min(480, width - 32));
			expect(await error.evaluate((element) => element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight)).toBe(true);
		}
	} finally {
		await browser.close();
	}
});
