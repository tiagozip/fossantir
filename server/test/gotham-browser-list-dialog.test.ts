import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps a list draft through pending and failed writes and ignores composition Enter", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-list-dialog.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing list fixture script");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/browser.css") return new Response(Bun.file(new URL("../../web/gotham/browser.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/browser.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	const release = Promise.withResolvers<void>();
	try {
		const page = await browser.newPage();
		let writes = 0;
		let stored: unknown;
		await page.route("**/gotham/api/v1/lists", async (route) => {
			writes += 1;
			stored = route.request().postDataJSON();
			if (writes === 1) {
				await release.promise;
				return route.fulfill({ status: 503, json: {} });
			}
			return route.fulfill({ json: { id: "saved-list" } });
		});
		await page.goto(`http://127.0.0.1:${server.port}/`);
		const dialog = page.getByRole("dialog", { name: "New list" });
		const input = dialog.getByRole("textbox", { name: "List name" });
		const create = dialog.getByRole("button", { name: "Create list", exact: true });
		await input.waitFor();
		await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; }" });
		await page.waitForTimeout(200);
		for (const width of [1171, 320, 240]) {
			await page.setViewportSize({ width, height: 615 });
			const bounds = await dialog.evaluate((element) => ({ width: element.getBoundingClientRect().width, scroll: element.scrollWidth, client: element.clientWidth }));
			expect(bounds.width).toBeLessThanOrEqual(width);
			expect(bounds.scroll).toBeLessThanOrEqual(bounds.client);
		}
		for (const height of [400, 240, 200, 160]) {
			await page.setViewportSize({ width: 320, height });
			const bounds = await create.boundingBox();
			const frame = await dialog.boundingBox();
			if (!bounds || !frame) throw new Error("Missing list dialog bounds");
			expect(frame.y + frame.height).toBeLessThanOrEqual(height);
			expect(bounds.y + bounds.height).toBeLessThanOrEqual(frame.y + frame.height);
			expect(bounds.y).toBeGreaterThanOrEqual(0);
			expect(bounds.y + bounds.height).toBeLessThanOrEqual(height);
		}
		await page.setViewportSize({ width: 1171, height: 615 });
		await input.fill("Keyboard draft");
		const composingStartedWrite = await input.evaluate((element) => {
			const originalFetch = window.fetch;
			let called = false;
			window.fetch = (...args) => { called = true; return originalFetch(...args); };
			try {
				element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
				return called;
			} finally {
				window.fetch = originalFetch;
			}
		});
		expect(composingStartedWrite).toBe(false);
		const request = page.waitForRequest("**/gotham/api/v1/lists");
		await input.evaluate((element) => {
			element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
			element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		});
		await request;
		expect(await input.getAttribute("readonly")).not.toBeNull();
		expect(await dialog.getByRole("button", { name: "Cancel", exact: true }).isDisabled()).toBe(true);
		await page.keyboard.press("Escape");
		expect(await dialog.isVisible()).toBe(true);
		expect(writes).toBe(1);
		release.resolve();
		await dialog.getByRole("alert").waitFor();
		expect(await input.inputValue()).toBe("Keyboard draft");
		await create.click();
		await page.getByText("Closed", { exact: true }).waitFor();
		expect(writes).toBe(2);
		expect(stored).toEqual({ title: "Keyboard draft", members: [{ id: "doc", title: "Report" }] });
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
