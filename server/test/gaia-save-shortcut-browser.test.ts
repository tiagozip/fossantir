import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("Ctrl+S saves the map once, updates it on the next press and never saves behind the discard alert", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await build.outputs.find((output) => output.path.endsWith(".css"))!.text()}`;
	const browser = await chromium.launch();
	const writes: { method: string; path: string }[] = [];
	const waitForWrites = async (count: number) => {
		const end = Date.now() + 10000;
		while (writes.length < count) {
			if (Date.now() > end) throw new Error(`expected ${count} writes, saw ${writes.length}`);
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		expect(writes.length).toBe(count);
	};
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
			if (url.pathname.startsWith("/gotham/api/v1/maps") && (method === "POST" || method === "PUT")) {
				writes.push({ method, path: url.pathname });
				const body = JSON.parse(route.request().postData() ?? "{}");
				return route.fulfill({ json: { ...body, id: "m1", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } });
			}
			if (url.pathname === "/gotham/api/v1/maps/m1") return route.fulfill({ json: { id: "m1", title: "Untitled map", annotations: [], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } });
			if (url.pathname === "/gotham/api/v1/maps") return route.fulfill({ json: { data: [] } });
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.locator(".gx-map-area").waitFor();
		const hasDefault = await page.evaluate(() => {
			const event = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, cancelable: true, bubbles: true });
			document.body.dispatchEvent(event);
			return event.defaultPrevented;
		});
		expect(hasDefault).toBe(true);
		await waitForWrites(1);
		expect(writes[0]).toEqual({ method: "POST", path: "/gotham/api/v1/maps" });

		await page.getByRole("status").filter({ hasText: "Saving map" }).waitFor({ state: "detached" });
		await page.keyboard.press("Control+s");
		await waitForWrites(2);
		expect(writes[1].method).toBe("PUT");
		expect(writes[1].path).toBe("/gotham/api/v1/maps/m1");

		await page.keyboard.press("s");
		await page.waitForTimeout(300);
		expect(writes.length).toBe(2);

		await page.getByRole("button", { name: "Draw point", exact: true }).click();
		const box = await page.locator("canvas.maplibregl-canvas").boundingBox();
		if (!box) throw new Error("Map canvas is unavailable");
		await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);
		await page.keyboard.press("Escape");
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.getByText("This map has unsaved annotations or a search that will be lost.").waitFor();
		await page.keyboard.press("Control+s");
		await page.waitForTimeout(300);
		expect(writes.length).toBe(2);
		await page.getByRole("button", { name: "Keep editing", exact: true }).click();
		await page.getByText("This map has unsaved annotations or a search that will be lost.").waitFor({ state: "detached" });
		await page.locator(".gx-map-area").click({ position: { x: 600, y: 400 } });
		await page.keyboard.press("Control+s");
		await waitForWrites(3);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
