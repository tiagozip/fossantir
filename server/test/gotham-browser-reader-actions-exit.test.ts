import { expect, test } from "bun:test";
import { pauseSoon } from "./clock-pause";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("does not activate a reader action while its menu is exiting", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
		if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
		if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Alpha", body: "Body", annotations: [] }] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const trigger = page.locator(".gx-br-objhead").getByRole("button", { name: "Actions", exact: true });
		await trigger.focus();
		await page.keyboard.press("Enter");
		const deleteItem = page.getByRole("menuitem", { name: "Delete document", exact: true });
		await deleteItem.focus();
		for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
			const outcome = await deleteItem.evaluate((item, init) => {
				const unhandled = item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init }));
				return { unhandled, focused: document.activeElement === item };
			}, init);
			expect(outcome).toEqual({ unhandled: true, focused: true });
		}
		await page.clock.install();
		await page.clock.pauseAt(new Date(Date.now() + 1000));
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await page.clock.resume();
		await deleteItem.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await page.getByRole("dialog", { name: "Delete document" }).count()).toBe(0);
		await trigger.click();
		await deleteItem.waitFor();
		const keyword = page.getByRole("textbox", { name: "Keyword" });
		await keyword.click();
		await deleteItem.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await keyword.evaluate((element) => document.activeElement === element)).toBe(true);
		await trigger.click();
		await deleteItem.waitFor();
		await deleteItem.focus();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await deleteItem.dispatchEvent("click");
		await page.clock.resume();
		await deleteItem.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await page.getByRole("dialog", { name: "Delete document" }).count()).toBe(0);
		expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
		await trigger.click();
		await deleteItem.focus();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		await page.clock.resume();
		const overview = page.getByRole("tab", { name: "Overview", exact: true });
		await deleteItem.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await overview.evaluate((element) => document.activeElement === element)).toBe(true);
		await trigger.click();
		await deleteItem.focus();
		await page.keyboard.press("Tab");
		await deleteItem.waitFor({ state: "hidden" });
		expect(await overview.evaluate((element) => document.activeElement === element)).toBe(true);
		await trigger.click();
		await deleteItem.focus();
		await page.keyboard.press("Shift+Tab");
		await deleteItem.waitFor({ state: "hidden" });
		expect(await page.locator(".gx-br-result").first().evaluate((element) => document.activeElement === element)).toBe(true);
		await trigger.click();
		await deleteItem.click();
		await page.getByRole("dialog", { name: "Delete document" }).waitFor();
		expect(await page.getByRole("dialog", { name: "Delete document" }).count()).toBe(1);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
