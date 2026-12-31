import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";

let output: string;
let script: string;

beforeAll(async () => {
	output = await mkdtemp(resolve(tmpdir(), "video-source-eligibility-"));
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gotham-video-flows.tsx")], outdir: output, target: "browser", format: "iife" });
	expect(build.success).toBe(true);
	script = await Bun.file(resolve(output, "gotham-video-flows.js")).text();
});

afterAll(async () => {
	await rm(output, { recursive: true, force: true });
});

test("source picker applies its camera limit after excluding airports without locations", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("**/*", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html><body><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
			if (path.endsWith("/objects/airports")) return route.fulfill({ json: { data: [
				...Array.from({ length: 10 }, (_, i) => ({ __apiName: "airports", __primaryKey: `unlocated-${i}`, name: `Unlocated airport ${i}` })),
				...Array.from({ length: 12 }, (_, i) => ({ __apiName: "airports", __primaryKey: `located-${i}`, name: `Harbor ${i}`, latitude: 51, longitude: i })),
			] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8963/workspace/fmv-player");
		await page.getByRole("slider", { name: "Timeline" }).waitFor();
		await page.getByRole("button", { name: "Harbor 0 apron camera", exact: true }).click();
		const choices = page.locator(".gx-vd-source-menu [role=menuitem]");
		await choices.first().waitFor();
		expect(await choices.count()).toBe(10);
		expect(await choices.allTextContents()).toEqual(Array.from({ length: 10 }, (_, i) => expect.stringContaining(`Harbor ${i} apron camera`)));
		await page.getByRole("menuitem", { name: /Harbor 9 apron camera/ }).click();
		expect(await page.locator(".gx-vd-title strong").textContent()).toBe("Harbor 9 apron camera");
	} finally {
		await browser.close();
	}
});
