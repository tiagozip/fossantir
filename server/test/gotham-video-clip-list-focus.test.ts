import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";

let output: string;
let script: string;

beforeAll(async () => {
	output = await mkdtemp(resolve(tmpdir(), "video-clip-list-focus-"));
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gotham-video-flows.tsx")], outdir: output, target: "browser", format: "iife" });
	expect(build.success).toBe(true);
	script = await Bun.file(resolve(output, "gotham-video-flows.js")).text();
});

afterAll(async () => {
	await rm(output, { recursive: true, force: true });
});

test.each(["uninterrupted", "focus moved", "blank pointer", "window blur"] as const)("delayed saved clip retry respects %s focus", async (mode) => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let requests = 0;
		let release!: () => void;
		const held = new Promise<void>((done) => { release = done; });
		await page.route("**/*", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html><body><button id="outside">Outside</button><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
			if (path.endsWith("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "harbor", name: "Harbor", latitude: 51, longitude: 0 }] } });
			if (path === "/gotham/api/v1/clips") {
				if (++requests > 1) await held;
				return route.fulfill({ status: 503, json: {} });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8963/workspace/fmv-player");
		const retry = page.getByRole("button", { name: "Retry loading saved clips", exact: true });
		await retry.waitFor();
		await retry.focus();
		await page.keyboard.press("Enter");
		await page.getByLabel("Loading saved clips", { exact: true }).waitFor();
		if (mode === "focus moved") {
			await page.locator("#outside").focus();
			await page.locator("#outside").evaluate((element) => (element as HTMLElement).blur());
		}
		if (mode === "blank pointer") await page.mouse.click(500, 10);
		if (mode === "window blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
		release();
		await retry.waitFor();
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(mode === "uninterrupted");
		expect(requests).toBe(2);
	} finally {
		await browser.close();
	}
});
