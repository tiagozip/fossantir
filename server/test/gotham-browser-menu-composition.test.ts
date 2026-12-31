import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps Sort, bulk Actions and reader Actions open and focused during composition", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Alpha", body: "Body", annotations: [] }, { id: "obj", title: "Bravo", source: "Person/one", body: "Text", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();

		const menus = [
			{
				trigger: page.getByRole("button", { name: "relevance", exact: true }),
				first: page.getByRole("menuitemradio", { name: "relevance", exact: true }),
				second: page.getByRole("menuitemradio", { name: "title", exact: true }),
			},
			{
				trigger: page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }),
				first: page.locator(".gx-br-bulk-menu").getByRole("menuitem", { name: "Open all objects in new tab" }),
				second: page.locator(".gx-br-bulk-menu").getByRole("menuitem", { name: "Add all objects to map" }),
			},
			{
				trigger: page.locator(".browser-reader-actions"),
				first: page.locator(".gx-br-reader-menu").getByRole("menuitem", { name: "New document" }),
				second: page.locator(".gx-br-reader-menu").getByRole("menuitem", { name: "Save" }),
			},
		];

		for (const { trigger, first, second } of menus) {
			await trigger.focus();
			await page.keyboard.press("Enter");
			await first.waitFor();
			await first.focus();
			for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
				for (const key of ["Tab", "ArrowDown", "End", "Home"]) {
					const unhandled = await first.evaluate((item, data) => item.dispatchEvent(new KeyboardEvent("keydown", { ...data.init, key: data.key, bubbles: true, cancelable: true })), { init, key });
					expect(unhandled).toBe(true);
					expect(await first.isVisible()).toBe(true);
					expect(await first.evaluate((item) => document.activeElement === item)).toBe(true);
				}
			}
			await page.keyboard.press("ArrowDown");
			expect(await second.evaluate((item) => document.activeElement === item)).toBe(true);
			await page.keyboard.press("Escape");
			await first.waitFor({ state: "hidden" });
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
