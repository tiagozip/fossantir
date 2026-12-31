import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("the map context menu copies the clicked coordinates and reports a clipboard failure", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await build.outputs.find((output) => output.path.endsWith(".css"))!.text()}`;
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await context.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.addInitScript(() => {
			const store = { text: "", fail: false };
			(window as unknown as { __clip: typeof store }).__clip = store;
			Object.defineProperty(navigator, "clipboard", {
				configurable: true,
				value: {
					writeText: async (text: string) => {
						if (store.fail) throw new Error("denied");
						store.text = text;
					},
				},
			});
		});
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (url.pathname.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"), "utf8") });
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.locator(".gx-map-area").waitFor();
		const box = await page.locator("canvas.maplibregl-canvas").boundingBox();
		if (!box) throw new Error("Map canvas is unavailable");
		const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

		await page.mouse.click(at.x, at.y, { button: "right" });
		const item = page.getByRole("menuitem", { name: /^Copy coordinates/ });
		const shown = await item.innerText();
		expect(shown).toMatch(/°\s[NS],\s.*°\s[EW]/);
		await item.click();
		await page.getByText("Coordinates copied.", { exact: true }).waitFor();
		const copied = await page.evaluate(() => (window as unknown as { __clip: { text: string } }).__clip.text);
		expect(copied).toMatch(/^\d+\.\d{5}° [NS], \d+\.\d{5}° [EW]$/);
		expect(shown).toContain(copied);

		await page.waitForTimeout(2500);
		await page.mouse.click(at.x + 20, at.y + 10, { button: "right" });
		await page.getByRole("menuitem", { name: /^Copy coordinates/ }).click();
		await page.waitForTimeout(2000);
		expect(await page.getByText("Coordinates copied.", { exact: true }).count()).toBe(1);

		await page.evaluate(() => {
			(window as unknown as { __clip: { fail: boolean } }).__clip.fail = true;
		});
		await page.mouse.click(at.x + 40, at.y + 30, { button: "right" });
		await page.getByRole("menuitem", { name: /^Copy coordinates/ }).click();
		await page.getByText("Coordinates could not be copied.", { exact: true }).waitFor();
		await page.waitForFunction(() => !document.querySelector(".gx-copy-notice")?.textContent?.includes("could not"), undefined, { timeout: 8000 });
		await page.mouse.click(at.x + 10, at.y + 10, { button: "right" });
		const exiting = page.getByRole("menuitem", { name: "Add point here", exact: true });
		await exiting.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await exiting.waitFor({ state: "detached" });
		expect(await page.locator("circle.gx-annotation-point").count()).toBe(0);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
