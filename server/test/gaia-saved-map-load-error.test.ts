import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect as expectBrowser } from "../../scripts/playwright-expect";

const root = join(import.meta.dir, "../..");

test("failed saved-map deep link reports an error and retries with keyboard focus", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find(output => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Gaia bundle");
	const css = ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css"].map(path => readFileSync(join(root, path), "utf8")).join("\n");
	const browser = await chromium.launch();
	let attempts = 0;
	let finishRetry = () => {};
	const retryGate = new Promise<void>(resolve => { finishRetry = resolve; });
	let finishCanceledRetry = () => {};
	const canceledRetryGate = new Promise<void>(resolve => { finishCanceledRetry = resolve; });
	let canceledAttempts = 0;
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("http://localhost/**", async route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", defaults: { gaiaBasemap: "dark" }, apps: { gaia: { enabled: true } } } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "u1", username: "analyst", displayName: "Analyst" } });
			if (path.endsWith("/prefs")) return route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {} } });
			if (path === "/gotham/api/v1/maps/map-canceled") {
				canceledAttempts++;
				if (canceledAttempts === 1) return route.fulfill({ status: 503, json: {} });
				await canceledRetryGate;
				return route.fulfill({ json: { id: "map-canceled", title: "Stale map", annotations: [{ id: "stale", kind: "point", coords: [[5, 50]], label: "Stale waypoint", color: "#FBB360" }] } });
			}
			if (path === "/gotham/api/v1/maps/map-missing") {
				attempts++;
				if (attempts <= 2) return route.fulfill({ status: 503, json: {} });
				await retryGate;
				return route.fulfill({ json: { id: "map-missing", title: "Restored maritime map", annotations: [{ id: "a1", kind: "point", coords: [[5, 50]], label: "Waypoint Alpha", color: "#FBB360" }] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.route("**/*", route => route.request().url().startsWith("http://localhost/") ? route.fallback() : route.abort());
		await page.goto("http://localhost/workspace/gaiaHomeApp?map=map-missing");
		const error = page.getByRole("alert").filter({ hasText: "Saved map could not be loaded." });
		await expectBrowser(error).toBeVisible();
		await error.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		await expectBrowser(error).toBeVisible();
		await expectBrowser(page.getByRole("status").filter({ hasText: "Loading saved map" })).not.toBeVisible();
		await error.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		await expectBrowser(error).not.toBeVisible();
		await expectBrowser(page.getByRole("status").filter({ hasText: "Loading saved map" })).toBeVisible();
		const search = page.getByRole("textbox", { name: "Search this map", exact: true });
		await search.fill("Airport");
		finishRetry();
		await expectBrowser(page.getByText("Annotations (1)", { exact: true })).toBeVisible();
		await expectBrowser(page.getByRole("status").filter({ hasText: "Loading saved map" })).not.toBeVisible();
		expect(attempts).toBe(3);
		expect(await search.evaluate(el => el === document.activeElement)).toBe(true);
		await page.goto("http://localhost/workspace/gaiaHomeApp?map=map-canceled");
		await expectBrowser(error).toBeVisible();
		await error.getByRole("button", { name: "Retry", exact: true }).click();
		await expectBrowser(page.getByRole("status").filter({ hasText: "Loading saved map" })).toBeVisible();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		expect(new URL(page.url()).searchParams.get("map")).toBeNull();
		const stale = page.waitForResponse(response => response.url().endsWith("/maps/map-canceled"));
		finishCanceledRetry();
		await (await stale).finished();
		await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		await page.getByRole("tab", { name: "Map layers", exact: true }).click();
		await expectBrowser(page.getByText("Annotations (0)", { exact: true })).toBeVisible();
	} finally {
		finishRetry();
		finishCanceledRetry();
		await browser.close();
	}
}, 240_000);
