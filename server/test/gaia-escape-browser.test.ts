import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("Escape leaves the drawing tool, then clears the selection, without discarding an unrelated draft", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await build.outputs.find((output) => output.path.endsWith(".css"))!.text()}`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (url.pathname.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"), "utf8") });
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "code", titleProperty: "name", properties: {} }] } });
			if (url.pathname.endsWith("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "AMS", name: "Amsterdam", lat: 52, lon: 4 }] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.locator(".gx-map-area").waitFor();
		const canvas = page.locator("canvas.maplibregl-canvas");
		const box = await canvas.boundingBox();
		if (!box) throw new Error("Map canvas is unavailable");

		await page.getByRole("button", { name: "Measure distance", exact: true }).click();
		await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.35);
		await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.55);
		await page.keyboard.press("Enter");
		const clearMeasurement = page.getByRole("button", { name: "Clear measurement", exact: true });
		await clearMeasurement.waitFor();
		await clearMeasurement.press("Enter");
		await clearMeasurement.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Measure distance", exact: true }).and(page.locator(":focus")).waitFor({ timeout: 15000 });
		await page.keyboard.press("Escape");

		await page.getByRole("button", { name: "Draw point", exact: true }).click();
		expect(await canvas.evaluate((element) => element.style.cursor)).toBe("crosshair");
		await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
		await page.locator(".gx-gaia-tooltip").waitFor({ state: "detached", timeout: 15000 });
		await page.keyboard.press("Escape");
		await canvas.evaluate((element) => new Promise<void>((resolve) => {
			const settle = () => (element.style.cursor !== "crosshair" ? resolve() : requestAnimationFrame(settle));
			setTimeout(resolve, 15000);
			settle();
		}));
		expect(await canvas.evaluate((element) => element.style.cursor)).not.toBe("crosshair");
		expect(await page.getByRole("button", { name: "Draw point", exact: true }).getAttribute("class")).not.toContain("gx-active");

		await page.getByRole("button", { name: "Draw line", exact: true }).click();
		await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3);
		await page.getByText("1 vertices", { exact: false }).waitFor();
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => !document.body.textContent?.includes("vertices"));
		expect(await page.getByRole("button", { name: "Draw line", exact: true }).getAttribute("class")).toContain("gx-active");
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Draw line", exact: true }).and(page.locator(":not(.gx-active)")).waitFor({ timeout: 15000 }).catch(() => undefined);
		expect(await page.getByRole("button", { name: "Draw line", exact: true }).getAttribute("class")).not.toContain("gx-active");

		await page.getByRole("button", { name: "Expand Airport", exact: true }).click();
		await page.getByRole("button", { name: "Amsterdam", exact: true }).click();
		await page.getByRole("complementary", { name: "Selection" }).waitFor();
		await page.getByRole("complementary", { name: "Selection" }).getByText("Amsterdam").first().waitFor();
		await page.keyboard.press("Escape");
		await page.getByText("Select objects on the map to get started", { exact: true }).waitFor();
		expect(await page.getByRole("complementary", { name: "Selection" }).count()).toBe(1);

		await page.getByRole("button", { name: "Draw point", exact: true }).click();
		await page.locator(".gx-left input").first().focus();
		await page.keyboard.press("Escape");
		expect(await canvas.evaluate((element) => element.style.cursor)).toBe("crosshair");
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
