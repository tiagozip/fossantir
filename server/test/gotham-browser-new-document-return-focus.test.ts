import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("closing the new document dialog returns focus to whichever control opened it", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "First", body: "Body", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const toolbar = page.getByRole("button", { name: "New document", exact: true });
		const readerActions = page.locator(".browser-reader-actions");
		const openFromToolbar = async () => {
			await toolbar.focus();
			await page.keyboard.press("Enter");
		};
		const openFromReaderMenu = async () => {
			await readerActions.focus();
			await page.keyboard.press("Enter");
			const item = page.getByRole("menuitem", { name: "New document", exact: true });
			await item.waitFor();
			await item.click();
		};
		for (const open of [openFromToolbar, openFromReaderMenu, openFromToolbar, openFromReaderMenu]) {
			const fromMenu = open === openFromReaderMenu;
			await open();
			await page.getByRole("dialog").waitFor();
			await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Title");
			await page.keyboard.press("Escape");
			await page.getByRole("dialog").waitFor({ state: "hidden" });
			const target = fromMenu ? readerActions : toolbar;
			await page.waitForFunction(
				(selector) => document.activeElement === document.querySelector(selector),
				fromMenu ? ".browser-reader-actions" : '[aria-label="New document"]',
			);
			expect(await target.evaluate((element) => document.activeElement === element)).toBe(true);
		}
		await openFromToolbar();
		await page.getByRole("dialog").waitFor();
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.getByRole("dialog").waitFor({ state: "hidden" });
		expect(await toolbar.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
