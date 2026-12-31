import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("showing a track trail draws its past positions and hiding it clears them", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "gaia-track-context-"));
	const browser = await chromium.launch();
	try {
		const gaia = resolve(import.meta.dir, "../../web/gotham/gaia.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {Gaia} from ${JSON.stringify(gaia)};createRoot(document.getElementById("root")).render(<Gaia/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
		const js = result.outputs.find((o) => o.path.endsWith(".js"));
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		let fetches = 0;
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<head><meta charset="utf-8"></head><body><div id="root"></div><script src="/preview.js"></script></body>' });
			if (url.pathname === "/preview.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: await js.text() });
			if (url.pathname.endsWith("/settings")) return route.fulfill({ json: { apps: {}, defaults: { gaiaMode: "globe", workbenchStages: [] } } });
			if (url.pathname.endsWith("/live/sources")) return route.fulfill({ json: { data: [{ id: "fleet", name: "Delivery fleet", kind: "csv", refreshSeconds: 1, builtin: false }] } });
			if (url.pathname.endsWith("/fleet/data")) { fetches += 1; return route.fulfill({ json: { id: "fleet", kind: "csv", fetchedAt: new Date().toISOString(), features: [1, 2].map((id) => ({ id: String(id), name: `Van ${id}`, source: "fleet", props: {}, geometry: { type: "Point", coordinates: [5 + id + fetches * 0.01, 50] } })) } }); }
			if (url.pathname.endsWith("/prefs")) return route.fulfill({ json: { trackIds: [] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?mode=globe&side=tracks&source=fleet");
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../web/gotham/gotham.css") });
		for (const css of result.outputs.filter((output) => output.path.endsWith(".css"))) await page.addStyleTag({ content: await css.text() });
		await page.getByRole("heading", { name: "Van 1", exact: true }).waitFor();
		expect(await page.locator(".gx-live-trail").count()).toBe(0);
		await page.getByRole("button", { name: "More actions for Van 1" }).click();
		await page.getByRole("menuitem", { name: "Show trail" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-live-trail").length === 1, undefined, { timeout: 15000 });
		expect(await page.locator(".gx-live-trail").count()).toBe(1);
		const first = await page.locator(".gx-live-trail").getAttribute("d");
		if (!first) throw new Error("No trail path");
		expect(first.split("L")).toHaveLength(2);
		await page.waitForFunction(() => (document.querySelector(".gx-live-trail")?.getAttribute("d") ?? "").split("L").length > 2, undefined, { timeout: 15000 });
		await page.getByRole("button", { name: "More actions for Van 1" }).click();
		await page.getByRole("menuitem", { name: "Hide trail" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-live-trail").length === 0);
		expect(await page.locator(".gx-live-trail").count()).toBe(0);
		await page.getByRole("menu", { name: "Track actions" }).waitFor({ state: "detached" });
		await page.getByRole("button", { name: "More actions for Van 2" }).click();
		await page.getByRole("menuitem", { name: "Show trail" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-live-trail").length === 1, undefined, { timeout: 15000 });
		await page.getByRole("button", { name: "Close live tracks" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-live-trail").length === 0);
		await page.getByRole("button", { name: "Live tracks", exact: true }).click();
		await page.getByRole("button", { name: "More actions for Van 2" }).click();
		await page.getByRole("menuitem", { name: "Show trail" }).waitFor();
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
