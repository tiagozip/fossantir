import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("failed detection density remains distinct from empty data and retries", async () => {
	const directory = await mkdtemp(join(tmpdir(), "video-density-retry-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {Video} from ${JSON.stringify(resolve(root, "web/gotham/video.tsx"))}; createRoot(document.getElementById("root")).render(<Video/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		let attempts = 0;
		let recover = true;
		await page.route("**/*", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "lisbon", name: "Lisbon", latitude: 38.77, longitude: -9.13 }] } });
			if (path.endsWith("/tracked_assets") || path === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [] } });
			if (path === "/gotham/api/v1/videodetections") {
				attempts++;
				return route.fulfill(!recover || attempts === 1 ? { status: 503, json: {} } : { json: { data: [{ id: "density", sourceId: "feed-lisbon", timestamp: "2026-11-28T14:00:10.000Z", count: 4 }] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("https://video.test/");
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/video.css", "web/gotham/video-frame.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		await page.addScriptTag({ content: script, type: "module" });
		const retry = page.getByRole("button", { name: "Retry detection density", exact: true });
		await retry.waitFor();
		expect(await page.locator(".gx-vd-histogram").getAttribute("aria-busy")).toBe("false");
		await page.emulateMedia({ forcedColors: "active" });
		expect(await retry.evaluate((element) => ({ border: getComputedStyle(element).borderTopStyle, color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor }))).toEqual({ border: "solid", color: "rgb(0, 0, 0)", background: "rgb(255, 255, 255)" });
		await page.emulateMedia({ forcedColors: "none" });
		recover = false;
		const timeline = page.getByRole("slider", { name: "Timeline" });
		await timeline.focus();
		await timeline.press("PageUp");
		await timeline.press("PageUp");
		expect(await timeline.getAttribute("aria-valuenow")).toBe("30");
		await retry.click();
		await retry.waitFor();
		expect(await timeline.getAttribute("aria-valuenow")).toBe("30");
		await retry.focus();
		await page.keyboard.press("Enter");
		await retry.waitFor();
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		recover = true;
		await retry.focus();
		await page.keyboard.press("Enter");
		for (let index = 0; index < 100 && attempts < 4; index++) await page.waitForTimeout(20);
		expect(attempts).toBe(4);
		await retry.waitFor({ state: "hidden" });
		expect(await page.getByRole("slider", { name: "Timeline" }).evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await page.locator(".gx-vd-histogram span").evaluateAll((bars) => bars.filter((bar) => Number.parseFloat((bar as HTMLElement).style.height) > 0).length)).toBe(1);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
