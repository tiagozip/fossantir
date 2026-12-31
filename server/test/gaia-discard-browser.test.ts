import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("new map and opening a saved map confirm before discarding unsaved work", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await build.outputs.find((output) => output.path.endsWith(".css"))!.text()}`;
	const browser = await chromium.launch();
	const saved: Record<string, unknown>[] = [{ id: "m1", title: "Stored map", annotations: [], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }];
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			const method = route.request().method();
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (url.pathname.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"), "utf8") });
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (url.pathname === "/gotham/api/v1/maps" && method === "POST") {
				const body = JSON.parse(route.request().postData() ?? "{}");
				const created = { ...body, id: `m${saved.length + 1}`, createdAt: "2026-02-01T00:00:00Z", updatedAt: "2026-02-01T00:00:00Z" };
				saved.push(created);
				return route.fulfill({ json: created });
			}
			if (url.pathname === "/gotham/api/v1/maps") return route.fulfill({ json: { data: saved } });
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.locator(".gx-map-area").waitFor();
		const canvas = page.locator("canvas.maplibregl-canvas");
		const box = await canvas.boundingBox();
		if (!box) throw new Error("Map canvas is unavailable");

		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		expect(await page.getByText("This map has unsaved annotations or a search that will be lost.").count()).toBe(0);

		await page.getByRole("button", { name: "Draw point", exact: true }).click();
		await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);
		await page.getByText("1 overlays", { exact: true }).waitFor();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.getByText("This map has unsaved annotations or a search that will be lost.").waitFor();
		await page.getByRole("button", { name: "Keep editing", exact: true }).click();
		await page.getByText("1 overlays", { exact: true }).waitFor();

		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.getByText("This map has unsaved annotations or a search that will be lost.").waitFor();
		await page.getByRole("button", { name: "Discard changes", exact: true }).click();
		await page.getByText("0 overlays", { exact: true }).waitFor();

		await page.getByRole("button", { name: "Draw point", exact: true }).click();
		await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.6);
		await page.getByText("1 overlays", { exact: true }).waitFor();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await page.waitForFunction(() => !document.body.textContent?.includes("Saving map"));
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		expect(await page.getByText("This map has unsaved annotations or a search that will be lost.").count()).toBe(0);
		await page.getByText("0 overlays", { exact: true }).waitFor();
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
