import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);
const build = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
if (!build.success) throw new Error(build.logs.map(String).join("\n"));
const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
const own = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
if (!js || !own) throw new Error("Missing Gotham assets");
const css = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();

test("keeps room dialog actions visible while the compact body scrolls", async () => {
	const room = { id: "room-1", title: "Harbor review", status: "active", createdAt: "2025-01-02", updatedAt: "2025-01-02", objects: [], tasks: [], log: [], members: [] };
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 150 } });
		await page.route("**/*", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/operation") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css + own });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: {}, defaults: {} } });
			if (path === "/gotham/api/v1/rooms") return route.fulfill({ json: { data: [room] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8952/workspace/operation");
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Rename room", exact: true }).click();
		const rename = page.getByRole("dialog", { name: "Rename room" });
		await rename.waitFor();
		await page.waitForFunction(() => !document.querySelector(".bp6-overlay-enter, .bp6-overlay-appear"));
		for (const height of [150, 120, 240]) {
			await page.setViewportSize({ width: 320, height });
			const bounds = await rename.boundingBox();
			if (!bounds) throw new Error("Missing rename dialog");
			expect(bounds.y).toBeGreaterThanOrEqual(0);
			expect(bounds.y + bounds.height).toBeLessThanOrEqual(height);
			for (const name of ["Cancel", "Rename"]) {
				const action = rename.getByRole("button", { name, exact: true });
				const box = await action.boundingBox();
				if (!box) throw new Error("Missing dialog action");
				expect(box.y).toBeGreaterThanOrEqual(bounds.y);
				expect(box.y + box.height).toBeLessThanOrEqual(height);
				expect(await action.evaluate((element) => {
					const rect = element.getBoundingClientRect();
					return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
				})).toBe(true);
			}
			await rename.getByRole("textbox", { name: "Room title" }).focus();
			const input = await rename.getByRole("textbox", { name: "Room title" }).boundingBox();
			const port = await rename.locator(".bp6-dialog-body").evaluate((element) => ({ top: element.getBoundingClientRect().top + element.clientTop, height: element.clientHeight }));
			if (!input) throw new Error("Missing title input");
			expect(input.y + input.height / 2).toBeGreaterThanOrEqual(port.top);
			expect(input.y + input.height / 2).toBeLessThanOrEqual(port.top + port.height);
		}
		await page.keyboard.press("Escape");
		await rename.waitFor({ state: "hidden" });
		await page.setViewportSize({ width: 320, height: 150 });
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		const create = page.getByRole("dialog", { name: "New room" });
		await create.waitFor();
		await page.waitForFunction(() => !document.querySelector(".bp6-overlay-enter, .bp6-overlay-appear"));
		await create.getByRole("textbox", { name: "Room title" }).fill("Harbor follow-up");
		const createAction = create.getByRole("button", { name: "Create room", exact: true });
		const createBounds = await createAction.boundingBox();
		if (!createBounds) throw new Error("Missing create action");
		expect(createBounds.y + createBounds.height).toBeLessThanOrEqual(150);
		expect(await create.locator(".bp6-dialog-body").evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
		await page.setViewportSize({ width: 1280, height: 800 });
		expect((await create.boundingBox())?.width).toBe(480);
	} finally {
		await browser.close();
	}
});
