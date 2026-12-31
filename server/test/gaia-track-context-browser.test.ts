import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("right-clicking the map offers place actions and track actions on a live marker", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "gaia-track-context-"));
	const browser = await chromium.launch();
	try {
		const gaia = resolve(import.meta.dir, "../../web/gotham/gaia.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {Gaia} from ${JSON.stringify(gaia)};createRoot(document.getElementById("root")).render(<Gaia/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
		const js = result.outputs.find((o) => o.path.endsWith(".js"));
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<head><meta charset="utf-8"></head><body><div id="root"></div><script src="/preview.js"></script></body>' });
			if (url.pathname === "/preview.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: await js.text() });
			if (url.pathname.endsWith("/settings")) return route.fulfill({ json: { apps: {}, defaults: { gaiaMode: "globe", workbenchStages: [] } } });
			if (url.pathname.endsWith("/live/sources")) return route.fulfill({ json: { data: [{ id: "fleet", name: "Delivery fleet", kind: "csv", refreshSeconds: 60, builtin: false }] } });
			if (url.pathname.endsWith("/fleet/data")) return route.fulfill({ json: { id: "fleet", kind: "csv", fetchedAt: new Date().toISOString(), features: [1, 2].map((id) => ({ id: String(id), name: id === 1 ? `Van ${id} ${"Long route name ".repeat(12)}` : `Van ${id}`, source: "fleet", props: {}, geometry: { type: "Point", coordinates: [5 + id, 50] } })) } });
			if (url.pathname.endsWith("/prefs")) return route.fulfill({ json: { trackIds: [] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?mode=globe&side=tracks&source=fleet");
		await page.getByRole("heading", { name: /^Van 1/ }).waitFor();
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../web/gotham/gotham.css") });
		await page.evaluate(() => { document.documentElement.classList.add("bp6-dark"); document.body.classList.add("bp6-dark"); });
		const canvas = page.locator(".gx-map-area canvas").first();
		await canvas.waitFor();
		const box = await page.evaluate(() => {
			const map = document.querySelector(".gx-map-area canvas");
			if (!map) return null;
			const rect = map.getBoundingClientRect();
			return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
		});
		if (!box) throw new Error("No map canvas");
		await canvas.click({ button: "right", position: { x: Math.round(box.width / 2), y: Math.round(box.height / 2) }, force: true });
		await page.getByRole("menuitem", { name: "Center map here" }).waitFor();
		expect(await page.getByRole("menuitem", { name: /Show in Selection/ }).count()).toBe(0);
		await page.keyboard.press("Escape");
		const marker = await page.evaluate(() => {
			const point = document.querySelector(".gx-live-point");
			if (!point) return null;
			const a = point.getBoundingClientRect();
			return { x: a.x + a.width / 2, y: a.y + a.height / 2 };
		});
		if (!marker) throw new Error("No live marker rendered");
		await page.mouse.move(marker.x, marker.y);
		await page.mouse.click(marker.x, marker.y, { button: "right" });
		const showItem = page.getByRole("menuitem", { name: /Show in Selection/ });
		expect(await showItem.textContent()).toMatch(/Van \d/);
		const menuWidth = await page.locator(".bp6-menu").first().evaluate((node) => node.getBoundingClientRect().width);
		expect(menuWidth).toBeLessThan(420);
		await showItem.dispatchEvent("click");
		await page.locator(".gx-sel-title").waitFor();
		expect(await page.locator(".gx-sel-kv").textContent()).toContain("Delivery fleet");
		expect(await page.locator(".gx-track-card-selected").count()).toBe(1);
		const again = await page.evaluate(() => {
			const point = document.querySelector(".gx-live-point");
			if (!point) return null;
			const a = point.getBoundingClientRect();
			return { x: a.x + a.width / 2, y: a.y + a.height / 2 };
		});
		if (!again) throw new Error("No live marker rendered");
		await page.mouse.click(again.x, again.y, { button: "right" });
		await page.getByRole("menuitem", { name: "Follow on map" }).dispatchEvent("click");
		expect(await page.getByRole("button", { name: "Stop following", exact: true }).count()).toBe(1);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
