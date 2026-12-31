import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("annotation rows zoom the map back to the drawn shape", async () => {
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
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.locator(".gx-map-area").waitFor();
		const canvas = page.locator("canvas.maplibregl-canvas");
		const box = await canvas.boundingBox();
		if (!box) throw new Error("Map canvas is unavailable");
		const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		const pointAt = async () => {
			const point = await page.locator("circle.gx-annotation-point").boundingBox();
			if (!point) return undefined;
			return { x: point.x + point.width / 2, y: point.y + point.height / 2 };
		};

		await page.getByRole("button", { name: "Draw point", exact: true }).click();
		await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.25);
		await page.keyboard.press("Escape");
		const drawn = await pointAt();
		if (!drawn) throw new Error("Point annotation did not render");
		expect(Math.abs(drawn.x - center.x)).toBeGreaterThan(100);

		await page.getByRole("button", { name: "Expand annotations", exact: true }).click();
		const row = page.getByRole("button", { name: "Zoom to Point 1", exact: true });
		const bounds = await row.boundingBox();
		if (!bounds) throw new Error("Annotation row has no bounds");
		expect(bounds.height).toBeLessThanOrEqual(28);
		await row.click();
		await page.waitForFunction(
			([cx, cy]) => {
				const circle = document.querySelector("circle.gx-annotation-point");
				if (!circle) return false;
				const rect = circle.getBoundingClientRect();
				return Math.abs(rect.x + rect.width / 2 - cx) < 4 && Math.abs(rect.y + rect.height / 2 - cy) < 4;
			},
			[center.x, center.y],
		);

		await page.getByRole("button", { name: "Draw line", exact: true }).click();
		await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.7);
		await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.8);
		await page.keyboard.press("Enter");
		await page.getByRole("button", { name: "Zoom to Line 2", exact: true }).click();
		await page.waitForFunction(
			([cx, cy]) => {
				const path = document.querySelector("path.gx-annotation-line");
				if (!path) return false;
				const rect = path.getBoundingClientRect();
				return Math.abs(rect.x + rect.width / 2 - cx) < 6 && Math.abs(rect.y + rect.height / 2 - cy) < 6 && rect.width > 40;
			},
			[center.x, center.y],
		);
		await page.getByRole("button", { name: "Zoom to all layers", exact: true }).click();
		await page.waitForFunction(
			() => {
				const point = document.querySelector("circle.gx-annotation-point")?.getBoundingClientRect();
				const line = document.querySelector("path.gx-annotation-line")?.getBoundingClientRect();
				const canvas = document.querySelector("canvas.maplibregl-canvas")?.getBoundingClientRect();
				if (!point || !line || !canvas) return false;
				return [point, line].every((shape) => shape.left >= canvas.left && shape.right <= canvas.right && shape.top >= canvas.top && shape.bottom <= canvas.bottom);
			},
			undefined,
			{ timeout: 5000 },
		);
		const annotations = page.getByRole("button", { name: "Collapse annotations", exact: true });
		await page.getByRole("button", { name: "Delete Point 1", exact: true }).press("Enter");
		expect(await annotations.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await page.locator("circle.gx-annotation-point").count()).toBe(0);
		await page.getByRole("button", { name: "Delete Line 2", exact: true }).press("Space");
		expect(await annotations.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await page.locator("path.gx-annotation-line").count()).toBe(0);

		await page.getByRole("button", { name: "Draw point", exact: true }).click();
		await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.25);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Delete Point 1", exact: true }).click();
		expect(await page.locator("circle.gx-annotation-point").count()).toBe(0);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
