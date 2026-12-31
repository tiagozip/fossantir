import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps a long delete confirmation alert and its actions inside compact viewports", async () => {
	const build = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const own = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham assets");
	const css = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const rooms = [{ id: "room-1", title: "OperationsRoom".repeat(12), status: "active", createdAt: "2025-01-02", updatedAt: "2025-01-02", objects: [], tasks: [], log: [], members: [] }];
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
		await page.route("**/*", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/operation") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css + own });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: {}, defaults: {} } });
			if (path === "/gotham/api/v1/rooms") return route.fulfill({ json: { data: rooms } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8952/workspace/operation");
		const header = page.locator(".gx-wr-head");
		await header.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Delete room", exact: true }).click();
		const alert = page.locator(".bp6-alert");
		await alert.waitFor();
		await page.waitForFunction(() => document.querySelector(".bp6-alert") && !document.querySelector(".bp6-overlay-enter, .bp6-overlay-appear"));
		for (const [width, height] of [[320, 240], [320, 150]] as const) {
			await page.setViewportSize({ width, height });
			const box = await alert.boundingBox();
			const cancel = await alert.getByRole("button", { name: "Cancel", exact: true }).boundingBox();
			const confirm = await alert.getByRole("button", { name: "Delete room", exact: true }).boundingBox();
			if (!box || !cancel || !confirm) throw new Error("Missing delete confirmation bounds");
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(width);
			expect(box.y).toBeGreaterThanOrEqual(0);
			expect(box.y + box.height).toBeLessThanOrEqual(height);
			expect(cancel.y).toBeGreaterThanOrEqual(box.y);
			expect(cancel.y + cancel.height).toBeLessThanOrEqual(height);
			expect(confirm.y).toBeGreaterThanOrEqual(box.y);
			expect(confirm.y + confirm.height).toBeLessThanOrEqual(height);
			expect(await alert.locator(".bp6-alert-body").evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
			expect(await alert.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		}
		await page.setViewportSize({ width: 1280, height: 800 });
		const desktop = await alert.boundingBox();
		if (!desktop) throw new Error("Missing desktop delete alert");
		expect(desktop.width).toBeLessThanOrEqual(400);
		expect(desktop.x).toBeGreaterThan(0);
		expect(desktop.y).toBeGreaterThan(0);
	} finally {
		await browser.close();
	}
});
