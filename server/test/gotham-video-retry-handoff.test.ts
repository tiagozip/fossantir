import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";

let output: string;
let script: string;

beforeAll(async () => {
	output = await mkdtemp(resolve(tmpdir(), "video-retry-handoff-"));
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gotham-video-flows.tsx")], outdir: output, target: "browser", format: "iife" });
	expect(build.success).toBe(true);
	script = await Bun.file(resolve(output, "gotham-video-flows.js")).text();
});

afterAll(async () => {
	await rm(output, { recursive: true, force: true });
});

test.each(["uninterrupted", "focus moved", "blank pointer", "window blur"] as const)("keyboard clip retry respects %s focus", async (mode) => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let clipRequests = 0;
		let sourceRequests = 0;
		let releaseSource!: () => void;
		const heldSource = new Promise<void>((resolve) => { releaseSource = resolve; });
		let release!: () => void;
		const held = new Promise<void>((resolve) => { release = resolve; });
		await page.route("**/*", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html><body><button id="outside">Outside</button><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
			if (path.endsWith("/objects/airports")) {
				sourceRequests++;
				if (sourceRequests === 1) return route.fulfill({ status: 503, json: {} });
				await heldSource;
				return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "airport", name: "Harbor", latitude: 51, longitude: 0 }] } });
			}
			if (path === "/gotham/api/v1/clips/inspection") {
				clipRequests++;
				if (clipRequests === 1) return route.fulfill({ status: 503, json: {} });
				await held;
				return route.fulfill({ json: { id: "inspection", sourceId: "feed-airport", title: "Inspection", annotations: [] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8963/workspace/fmv-player?clip=inspection");
		await page.getByRole("heading", { name: "Could not load clip" }).waitFor();
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		await retry.focus();
		await page.keyboard.press("Enter");
		await page.getByLabel("Loading clip", { exact: true }).waitFor();
		if (mode === "focus moved") {
			await page.locator("#outside").focus();
			await page.locator("#outside").evaluate((element) => (element as HTMLElement).blur());
		}
		if (mode === "blank pointer") await page.mouse.click(500, 500);
		if (mode === "window blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
		release();
		await page.getByRole("heading", { name: "Could not load video sources" }).waitFor();
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(mode === "uninterrupted");
		if (mode !== "uninterrupted") await retry.focus();
		await page.keyboard.press("Enter");
		await page.getByLabel("Loading video sources", { exact: true }).waitFor();
		if (mode === "blank pointer") await page.mouse.click(500, 500);
		releaseSource();
		await page.getByRole("slider", { name: "Timeline" }).waitFor();
		expect(sourceRequests).toBe(2);
		expect(await page.getByRole("slider", { name: "Timeline" }).evaluate((element) => document.activeElement === element)).toBe(mode !== "blank pointer");
	} finally {
		await browser.close();
	}
});
