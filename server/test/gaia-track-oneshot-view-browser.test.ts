import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("restoring a saved view releases live track follow", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "gaia-track-oneshot-"));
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
			if (url.pathname.endsWith("/fleet/data")) return route.fulfill({ json: { id: "fleet", kind: "csv", fetchedAt: new Date().toISOString(), features: [{ id: "van-3", name: "Van 3", source: "fleet", props: { type: "Delivery van" }, geometry: { type: "Point", coordinates: [7, 51] } }] } });
			if (url.pathname.endsWith("/prefs")) return route.fulfill({ json: { trackIds: [] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?mode=globe&side=tracks&source=fleet");
		await page.getByRole("heading", { name: "Van 3", exact: true }).waitFor();
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../web/gotham/gotham.css") });
		await page.evaluate(() => { document.documentElement.classList.add("bp6-dark"); document.body.classList.add("bp6-dark"); });

		const card = page.locator(".gx-track-context").filter({ has: page.getByRole("heading", { name: "Van 3", exact: true }) });
		const follow = card.getByRole("button", { name: "Follow on map", exact: true });
		const stop = card.getByRole("button", { name: "Stop following", exact: true });

		const bookmarks = page.getByRole("button", { name: "Bookmarks" });
		await bookmarks.click();
		await page.getByRole("menuitem", { name: "Bookmark this view" }).click();
		await page.keyboard.press("Escape");

		await follow.click();
		await stop.waitFor();

		await bookmarks.click();
		const saved = page.getByRole("menuitem", { name: /^-?\d+\.\d\d, / }).first();
		await saved.waitFor();
		await saved.click();
		await follow.waitFor({ timeout: 5000 });
		expect(await follow.getAttribute("aria-pressed")).toBe("false");
		expect(await stop.count()).toBe(0);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240000);

test("keyboard panning the map releases live track follow", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "gaia-track-keypan-"));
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
			if (url.pathname.endsWith("/fleet/data")) return route.fulfill({ json: { id: "fleet", kind: "csv", fetchedAt: new Date().toISOString(), features: [{ id: "van-3", name: "Van 3", source: "fleet", props: { type: "Delivery van" }, geometry: { type: "Point", coordinates: [7, 51] } }] } });
			if (url.pathname.endsWith("/prefs")) return route.fulfill({ json: { trackIds: [] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?mode=globe&side=tracks&source=fleet");
		await page.getByRole("heading", { name: "Van 3", exact: true }).waitFor();
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../web/gotham/gotham.css") });
		await page.evaluate(() => { document.documentElement.classList.add("bp6-dark"); document.body.classList.add("bp6-dark"); });

		const card = page.locator(".gx-track-context").filter({ has: page.getByRole("heading", { name: "Van 3", exact: true }) });
		const follow = card.getByRole("button", { name: "Follow on map", exact: true });
		const stop = card.getByRole("button", { name: "Stop following", exact: true });

		await follow.click();
		await stop.waitFor();
		const canvas = page.locator(".gx-map-area canvas").first();
		await canvas.focus();
		for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
		await follow.waitFor({ timeout: 5000 });
		expect(await follow.getAttribute("aria-pressed")).toBe("false");
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240000);
