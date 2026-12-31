import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("moves focus to the empty reader after deleting the last document", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const source = Promise.withResolvers<void>();
	let holdSource = false;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Alpha", body: "Body", annotations: [] }] });
			if (path === "/gotham/api/v1/documents/doc" && request.method === "GET") return Response.json({ id: "doc", title: "Alpha", body: "Body", annotations: [] });
			if (path === "/gotham/api/v1/documents/doc" && request.method === "DELETE") return new Response(null, { status: 204 });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") { if (holdSource) await source.promise; return Response.json({ data: [] }); }
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions" }).click();
		await page.getByRole("menuitem", { name: "Delete document" }).click();
		const cancelled = page.getByRole("dialog", { name: "Delete document" });
		await page.locator(".bp6-dialog-container.bp6-overlay-enter-done").waitFor();
		await cancelled.getByRole("button", { name: "Cancel" }).click();
		await cancelled.waitFor({ state: "detached" });
		expect(await page.locator(".browser-reader-actions").evaluate((element) => document.activeElement === element)).toBe(true);
		await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions" }).click();
		await page.getByRole("menuitem", { name: "Delete document" }).click();
		const dialog = page.getByRole("dialog", { name: "Delete document" });
		await page.locator(".bp6-dialog-container.bp6-overlay-enter-done").waitFor();
		await dialog.getByRole("button", { name: "Delete document" }).focus();
		await page.keyboard.press("Enter");
		const create = page.locator(".gx-br-view").getByRole("button", { name: "New document" });
		await create.waitFor();
		await dialog.waitFor({ state: "detached" });
		expect(await create.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.reload();
		await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions" }).click();
		await page.getByRole("menuitem", { name: "Delete document" }).click();
		const secondDialog = page.getByRole("dialog", { name: "Delete document" });
		await page.locator(".bp6-dialog-container.bp6-overlay-enter-done").waitFor();
		await secondDialog.getByRole("button", { name: "Delete document" }).click();
		await page.waitForFunction(() => !document.querySelector(".bp6-overlay-open:has(.gx-br-delete-dialog)"));
		await page.getByRole("textbox", { name: "Keyword" }).focus();
		expect(await page.getByRole("textbox", { name: "Keyword" }).evaluate((element) => document.activeElement === element)).toBe(true);
		await secondDialog.waitFor({ state: "detached" });
		expect(await page.getByRole("textbox", { name: "Keyword" }).evaluate((element) => document.activeElement === element)).toBe(true);
		holdSource = true;
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions" }).click();
		await page.getByRole("menuitem", { name: "Delete document" }).click();
		const pendingDialog = page.getByRole("dialog", { name: "Delete document" });
		await page.locator(".bp6-dialog-container.bp6-overlay-enter-done").waitFor();
		await pendingDialog.getByRole("button", { name: "Delete document" }).focus();
		await page.keyboard.press("Enter");
		await page.getByRole("status", { name: "Loading object documents" }).waitFor();
		await pendingDialog.waitFor({ state: "detached" });
		const keyword = page.getByRole("textbox", { name: "Keyword" });
		expect(await keyword.evaluate((element) => document.activeElement === element)).toBe(true);
		source.resolve();
		await create.waitFor();
		expect(await keyword.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		source.resolve();
		await browser.close();
		server.stop(true);
	}
});
