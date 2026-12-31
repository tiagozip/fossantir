import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect as expectBrowser } from "../../scripts/playwright-expect";

const root = join(import.meta.dir, "../..");

test("deleting the last bookmark keeps focus in the open menu", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find(output => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Gaia bundle");
	const css = ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css"].map(path => readFileSync(join(root, path), "utf8")).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.addInitScript(() => localStorage.setItem("gotham.bookmarks", JSON.stringify([{ id: "view1", name: "Saved view", view: { lon: 5, lat: 50, zoom: 5 } }])));
		await page.route("http://localhost/**", async route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", defaults: { gaiaBasemap: "dark" }, apps: { gaia: { enabled: true } } } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "u1", username: "analyst", displayName: "Analyst" } });
			if (path.endsWith("/prefs")) return route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {} } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.route("**/*", route => route.request().url().startsWith("http://localhost/") ? route.fallback() : route.abort());
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.getByRole("button", { name: "Bookmarks", exact: true }).click();
		const add = page.getByRole("menuitem", { name: "Bookmark this view", exact: true });
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Bookmark this view");
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: /^Saved view\b/ }).evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("button", { name: "Delete bookmark Saved view", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await expectBrowser(add).toBeVisible();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Bookmark this view");
		expect(await page.evaluate(() => localStorage.getItem("gotham.bookmarks"))).toBe("[]");
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await add.waitFor({ state: "detached" });
		expect(await page.evaluate(() => localStorage.getItem("gotham.bookmarks"))).toBe("[]");
		await page.getByRole("button", { name: "Bookmarks", exact: true }).click();
		const closingAdd = await add.elementHandle();
		await add.focus();
		await page.keyboard.press("Escape");
		await closingAdd.dispatchEvent("click");
		await add.waitFor({ state: "detached" });
		expect(await page.evaluate(() => localStorage.getItem("gotham.bookmarks"))).toBe("[]");
		await page.getByRole("button", { name: "Bookmarks", exact: true }).click();
		await add.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Shift+Tab");
		await add.waitFor({ state: "detached" });
		expect(await page.getByRole("button", { name: "Map legend", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		await page.getByRole("button", { name: "Bookmarks", exact: true }).click();
		await add.press("Enter");
		await add.waitFor({ state: "detached" });
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gotham.bookmarks") ?? "[]").length)).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);
