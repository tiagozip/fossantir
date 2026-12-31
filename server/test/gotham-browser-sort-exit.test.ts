import { expect, test } from "bun:test";
import { pauseSoon } from "./clock-pause";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("does not change sort after dismissing its menu by keyboard", async () => {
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
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Alpha", body: "Body", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const trigger = page.getByRole("button", { name: "relevance", exact: true });
		await trigger.focus();
		await page.keyboard.press("Enter");
		const relevanceInitial = page.getByRole("menuitemradio", { name: "relevance", exact: true });
		await relevanceInitial.waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
		expect(await relevanceInitial.evaluate((element) => document.activeElement === element)).toBe(true);
		for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
			await relevanceInitial.evaluate((item, init) => item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init })), init);
			expect(await relevanceInitial.isVisible()).toBe(true);
			expect(await relevanceInitial.evaluate((element) => document.activeElement === element)).toBe(true);
		}
		const title = page.getByRole("menuitemradio", { name: "title", exact: true });
		await title.focus();
		await page.clock.install();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await title.dispatchEvent("click");
		await page.clock.resume();
		await title.waitFor({ state: "hidden" });
		expect(await trigger.count()).toBe(1);
		expect(await page.getByRole("button", { name: "title", exact: true }).count()).toBe(0);
		await trigger.click();
		await title.focus();
		await page.keyboard.press("Enter");
		await title.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		const selected = page.getByRole("button", { name: "title", exact: true });
		expect(await selected.count()).toBe(1);
		expect(await selected.evaluate((element) => document.activeElement === element)).toBe(true);
		const titleTrigger = page.getByRole("button", { name: "title", exact: true });
		await titleTrigger.click();
		await page.getByRole("menuitemradio", { name: "relevance", exact: true }).waitFor();
		const keyword = page.getByRole("textbox", { name: "Keyword" });
		await keyword.click();
		await page.getByRole("menuitemradio", { name: "relevance", exact: true }).waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await keyword.evaluate((element) => document.activeElement === element)).toBe(true);
		await titleTrigger.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitemradio", { name: "relevance", exact: true }).focus();
		await page.keyboard.press("Escape");
		await page.getByRole("menuitemradio", { name: "relevance", exact: true }).waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await titleTrigger.evaluate((element) => document.activeElement === element)).toBe(true);
		await titleTrigger.click();
		await page.getByRole("menuitemradio", { name: "relevance", exact: true }).focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => !!document.activeElement?.closest(".gx-br-sort-menu"))).toBe(false);
		await titleTrigger.click();
		await page.getByRole("menuitemradio", { name: "relevance", exact: true }).focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Shift+Tab");
		const divider = page.getByRole("separator", { name: "Resize filters" });
		expect(await divider.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.getByRole("menuitemradio", { name: "relevance", exact: true }).waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await divider.evaluate((element) => document.activeElement === element)).toBe(true);
		await titleTrigger.click();
		const relevance = page.getByRole("menuitemradio", { name: "relevance", exact: true });
		await relevance.click();
		await keyword.focus();
		await relevance.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await keyword.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.getByRole("button", { name: "relevance", exact: true }).focus();
		await page.keyboard.press("Enter");
		const highlights = page.getByRole("menuitemradio", { name: "highlights", exact: true });
		await highlights.focus();
		await page.keyboard.press("Tab");
		await highlights.waitFor({ state: "hidden" });
		expect(await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).evaluate((element) => document.activeElement === element)).toBe(true);
		await page.getByRole("button", { name: "relevance", exact: true }).focus();
		await page.keyboard.press("Enter");
		await highlights.focus();
		await page.keyboard.press("Shift+Tab");
		await highlights.waitFor({ state: "hidden" });
		expect(await page.getByRole("separator", { name: "Resize filters" }).evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
