import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect as expectBrowser } from "../../scripts/playwright-expect";

const root = join(import.meta.dir, "../..");

test("Gaia home Retry preserves keyboard focus on artifact search", async () => {
	const build = await Bun.build({
		entrypoints: [join(root, "web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Gaia bundle");
	const css = ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css"].map((path) => readFileSync(join(root, path), "utf8")).join("\n");
	const browser = await chromium.launch();
	let failDecks = true;
	let finishRetry = () => {};
	const retryGate = new Promise<void>((resolve) => {
		finishRetry = resolve;
	});
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("http://localhost/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", defaults: { gaiaBasemap: "dark" }, apps: { gaia: { enabled: true } } } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "u1", username: "analyst", displayName: "Analyst" } });
			if (path.endsWith("/prefs")) return route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {} } });
			if (path === "/gotham/api/v1/decks") {
				if (failDecks) return route.fulfill({ status: 503, json: {} });
				await retryGate;
				return route.fulfill({ json: { data: [{ id: "d1", title: "Maritime briefing", createdBy: "u1", updatedAt: "2026-01-02T00:00:00.000Z" }] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.route("**/*", (route) => (route.request().url().startsWith("http://localhost/") ? route.fallback() : route.abort()));
		await page.goto("http://localhost/workspace/gaiaHomeApp?home=1");
		const error = page.getByRole("alert").filter({ hasText: "Could not load artifacts" });
		await expectBrowser(error).toBeVisible();
		const summary = page.locator(".gx-gh-summary");
		await expectBrowser(summary).toHaveText("Artifact counts unavailable");
		failDecks = false;
		await error.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		await expectBrowser(error).not.toBeVisible();
		await expectBrowser(summary).toHaveText("Loading artifact counts");
		const search = page.getByRole("textbox", { name: "Search artifacts", exact: true });
		expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
		finishRetry();
		await expectBrowser(page.getByText("Maritime briefing", { exact: true })).toBeVisible();
		await expectBrowser(summary).toContainText("1 artifact");
		await expectBrowser(summary).toContainText("Saved in this workspace");
		expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		finishRetry();
		await browser.close();
	}
}, 240_000);
