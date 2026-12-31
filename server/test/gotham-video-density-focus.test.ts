import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");
let directory: string;
let script: string;
let styles: string;

beforeAll(async () => {
	directory = await mkdtemp(join(tmpdir(), "video-density-focus-"));
	const entry = join(directory, "entry.tsx");
	await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {Video} from ${JSON.stringify(resolve(root, "web/gotham/video.tsx"))}; createRoot(document.getElementById("root")).render(<Video/>);`);
	const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
	expect(build.success).toBe(true);
	script = (await build.outputs.find((output) => output.path.endsWith(".js"))?.text()) ?? "";
	expect(script).toBeTruthy();
	styles = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/video.css", "web/gotham/video-frame.css"].map((path) => Bun.file(resolve(root, path)).text()))).join("\n");
});

afterAll(async () => {
	await rm(directory, { recursive: true, force: true });
});

test.each(["uninterrupted", "focus moved", "blank pointer", "window blur"] as const)("delayed detection density retry respects %s focus", async (mode) => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		let attempts = 0;
		let release!: () => void;
		const held = new Promise<void>((done) => { release = done; });
		await page.route("**/*", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><button id="outside">Outside</button><div id="root"></div><script type="module" src="/app.js"></script></body></html>' });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: styles });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
			if (path.endsWith("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "lisbon", name: "Lisbon", latitude: 38.77, longitude: -9.13 }] } });
			if (path.endsWith("/tracked_assets") || path === "/gotham/api/v1/clips") return route.fulfill({ json: { data: [] } });
			if (path === "/gotham/api/v1/videodetections") {
				attempts++;
				if (attempts === 1) return route.fulfill({ status: 503, json: {} });
				await held;
				return route.fulfill({ json: { data: [{ id: "density", sourceId: "feed-lisbon", timestamp: "2026-11-28T14:00:10.000Z", count: 4 }] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("https://video.test/");
		const retry = page.getByRole("button", { name: "Retry detection density", exact: true });
		await retry.waitFor();
		await retry.focus();
		await page.keyboard.press("Enter");
		for (let index = 0; index < 100 && attempts < 2; index++) await page.waitForTimeout(20);
		expect(attempts).toBe(2);
		if (mode === "focus moved") {
			await page.locator("#outside").focus();
			await page.locator("#outside").evaluate((element) => (element as HTMLElement).blur());
		}
		if (mode === "blank pointer") await page.mouse.click(1100, 20);
		if (mode === "window blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
		release();
		await retry.waitFor({ state: "hidden" });
		await page.waitForTimeout(50);
		const timeline = page.getByRole("slider", { name: "Timeline" });
		expect(await timeline.evaluate((element) => document.activeElement === element)).toBe(mode === "uninterrupted");
	} finally {
		await browser.close();
	}
}, 120_000);
