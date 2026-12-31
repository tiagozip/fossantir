import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect as expectBrowser } from "../../scripts/playwright-expect";

const root = join(import.meta.dir, "../..");

test("holding the Bookmarks opening key does not activate a newly focused item", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find(output => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Gaia bundle");
	const css = ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css"].map(path => readFileSync(join(root, path), "utf8")).join("\n");
	const browser = await chromium.launch();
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
			return route.fulfill({ json: { data: [] } });
		});
		await page.route("**/*", route => route.request().url().startsWith("http://localhost/") ? route.fallback() : route.abort());
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		const trigger = page.getByRole("button", { name: "Bookmarks", exact: true });
		const add = page.getByRole("menuitem", { name: "Bookmark this view", exact: true });
		await trigger.focus();
		await page.keyboard.down("Enter");
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Bookmark this view");
		await page.keyboard.down("Enter");
		await page.keyboard.up("Enter");
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gotham.bookmarks") ?? "[]").length)).toBe(0);
		await expectBrowser(add).toBeVisible();
		await add.press("Enter");
		await add.waitFor({ state: "detached" });
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gotham.bookmarks") ?? "[]").length)).toBe(1);
		await trigger.focus();
		await page.keyboard.down("Space");
		await page.keyboard.up("Space");
		await add.waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Bookmark this view");
		await page.getByRole("button", { name: /^Delete bookmark / }).click();
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gotham.bookmarks") ?? "[]").length)).toBe(0);
		await add.press("Space");
		await add.waitFor({ state: "detached" });
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gotham.bookmarks") ?? "[]").length)).toBe(1);
		await trigger.focus();
		await page.keyboard.down("Enter");
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Bookmark this view");
		await page.evaluate(() => window.dispatchEvent(new Event("blur")));
		await page.keyboard.up("Enter");
		await page.getByRole("button", { name: /^Delete bookmark / }).click();
		await add.press("Enter");
		await add.waitFor({ state: "detached" });
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gotham.bookmarks") ?? "[]").length)).toBe(1);
		await trigger.focus();
		await page.keyboard.down("Enter");
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Bookmark this view");
		await page.keyboard.press("Escape");
		await page.keyboard.up("Enter");
		await add.waitFor({ state: "detached" });
		await trigger.press("Enter");
		await expectBrowser(add).toBeVisible();
		await add.focus();
		for (const key of ["Enter", " "]) {
			for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
				await add.dispatchEvent("keydown", { key, ...composition, bubbles: true, cancelable: true });
				expect(await trigger.getAttribute("aria-expanded")).toBe("true");
				expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gotham.bookmarks") ?? "[]").length)).toBe(1);
			}
		}
		await add.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true });
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		await page.keyboard.press("Escape");
		await add.waitFor({ state: "detached" });
		expect(await trigger.evaluate(el => el === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);
