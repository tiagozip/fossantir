import { expect, test } from "bun:test";
import { pauseSoon } from "./clock-pause";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("bulk Actions include the native map and list-removal commands", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const original = [{ id: "doc", title: "Alpha", body: "Hello", annotations: [] }, { id: "obj", title: "Bravo", source: "Person/one", body: "Text", annotations: [] }];
	let list = { id: "list", title: "Review", members: [{ id: "doc", title: "Alpha" }, { id: "obj", title: "Bravo", source: "Person/one" }, { id: "else", title: "Other" }] };
	let updates = 0;
	let listReads = 0;
	const release = Promise.withResolvers<void>();
	const releaseLists = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: original });
			if (path === "/gotham/api/v1/lists") {
				listReads++;
				if (listReads === 2) return Response.json({}, { status: 503 });
				if (listReads === 3) { await releaseLists.promise; return Response.json({ data: [] }); }
				return Response.json({ data: [list] });
			}
			if (path === "/gotham/api/v1/lists/list" && request.method === "GET") return Response.json(list);
			if (path === "/gotham/api/v1/lists/list" && request.method === "PUT") {
				updates++;
				if (updates === 1) {
					await release.promise;
					return Response.json({}, { status: 503 });
				}
				list = { ...list, ...(await request.json()) };
				return Response.json(list);
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const trigger = page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true });
		const background = () => trigger.evaluate((element) => getComputedStyle(element).backgroundColor);
		const restingBackground = await background();
		await trigger.click();
		const menu = page.locator(".gx-br-bulk-menu .bp6-menu");
		await menu.waitFor();
		await page.mouse.move(0, 0);
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		expect(await background()).toBe("rgb(223, 224, 228)");
		expect(await menu.getByText("For all results (up to 10,000)").count()).toBe(1);
		expect(await menu.getByRole("menuitem", { name: "Add all objects to map" }).isEnabled()).toBe(true);
		expect(await menu.getByRole("menuitem", { name: "Remove from list" }).isEnabled()).toBe(true);
		await page.addStyleTag({ content: "*, *::before, *::after { animation: none !important; transition: none !important; }" });
		await page.waitForTimeout(50);
		const bounds = await menu.boundingBox();
		expect(bounds?.width).toBe(160);
		expect(bounds?.height).toBe(184);
		expect(bounds?.x).toBe(198);
		expect(bounds?.y).toBe(67);
		const arrow = page.locator(".gx-br-bulk-menu.bp6-popover-placement-bottom .bp6-popover-arrow");
		expect(await arrow.evaluate((element) => {
			const svg = element.querySelector("svg");
			if (!svg) throw new Error("Missing popover arrow");
			return [getComputedStyle(svg).scale, getComputedStyle(svg).translate, getComputedStyle(element, "::before").scale];
		})).toEqual(["0.6", "5px -1.6px", "0.6"]);
		expect(await menu.locator(".bp6-menu-item").count()).toBe(6);
		expect(await menu.locator(".bp6-menu-item").first().evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("6px");
		expect(await menu.locator(".bp6-menu-header .bp6-heading").first().evaluate((element) => ({ weight: getComputedStyle(element).fontWeight, color: getComputedStyle(element).color }))).toEqual({ weight: "400", color: "rgb(167, 177, 189)" });
		expect(await menu.locator(".bp6-menu-item > .bp6-text-overflow-ellipsis").first().evaluate((element) => getComputedStyle(element).top)).toBe("1px");
		await trigger.click();
		await menu.waitFor({ state: "hidden" });
		await page.mouse.move(0, 0);
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		expect(await background()).toBe(restingBackground);
		await page.setViewportSize({ width: 320, height: 200 });
		await trigger.click();
		await menu.waitFor();
		const shortBounds = await menu.boundingBox();
		expect(shortBounds?.y).toBeGreaterThanOrEqual(0);
		expect((shortBounds?.y ?? 0) + (shortBounds?.height ?? 0)).toBeLessThanOrEqual(200);
		const download = menu.getByRole("menuitem", { name: "Download 2 objects as .docx" });
		await menu.getByRole("menuitem", { name: "Open all objects in new tab" }).focus();
		await page.keyboard.press("End");
		expect(await download.evaluate((element) => document.activeElement === element)).toBe(true);
		const visibleBounds = await download.boundingBox();
		expect((visibleBounds?.y ?? 0) + (visibleBounds?.height ?? 0)).toBeLessThanOrEqual(200);
		await trigger.click();
		await page.setViewportSize({ width: 1171, height: 615 });
		await trigger.click();
		await menu.waitFor();
		await trigger.click();
		await menu.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
		await trigger.click();
		const createItem = menu.getByRole("menuitem", { name: "Add all objects to new list" });
		await createItem.focus();
		for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
			await createItem.evaluate((item, init) => item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init })), init);
			expect(await menu.isVisible()).toBe(true);
			expect(await createItem.evaluate((item) => item === document.activeElement)).toBe(true);
		}
		await page.clock.install();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await createItem.dispatchEvent("click");
		await page.clock.resume();
		await menu.waitFor({ state: "hidden" });
		expect(await page.getByRole("dialog", { name: "New list" }).count()).toBe(0);
		await trigger.click();
		const first = menu.getByRole("menuitem", { name: "Open all objects in new tab" });
		await first.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => !!document.activeElement?.closest(".gx-br-bulk-menu"))).toBe(false);
		await menu.waitFor({ state: "hidden" });
		await trigger.click();
		const keyword = page.getByRole("textbox", { name: "Keyword" });
		await keyword.click();
		await menu.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await keyword.evaluate((element) => document.activeElement === element)).toBe(true);
		await trigger.click();
		await keyword.click();
		await trigger.focus();
		await menu.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
		await trigger.focus();
		await page.keyboard.press("Enter");
		await menu.getByRole("menuitem", { name: "Open all objects in new tab" }).focus();
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
		await trigger.click();
		await menu.getByRole("menuitem", { name: "Remove from list" }).click();
		const dialog = page.getByRole("dialog", { name: "Remove from list" });
		const select = dialog.getByRole("combobox", { name: "List" });
		await select.selectOption("list");
		const remove = dialog.getByRole("button", { name: "Remove", exact: true });
		await remove.evaluate((element) => { (element as HTMLElement).click(); (element as HTMLElement).click(); });
		expect(await select.isDisabled()).toBe(true);
		await page.keyboard.press("Escape");
		expect(await dialog.isVisible()).toBe(true);
		release.resolve();
		await dialog.getByRole("alert").waitFor();
		expect(updates).toBe(1);
		expect(await select.inputValue()).toBe("list");
		await remove.click();
		await dialog.waitFor({ state: "hidden" });
		expect(updates).toBe(2);
		expect(list.members).toEqual([{ id: "else", title: "Other" }]);
		await trigger.click();
		await menu.getByRole("menuitem", { name: "Add all objects to map" }).click();
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gotham.workspace") ?? "[]"))).toEqual([{ type: "Person", pk: "one" }]);
		await page.goBack();
		await page.locator(".gx-br-result").first().waitFor();
		await trigger.click();
		await menu.getByRole("menuitem", { name: /^Add \d+ objects? to list$/ }).click();
		const addDialog = page.getByRole("dialog", { name: "Add to list" });
		await addDialog.getByRole("alert").waitFor();
		const retry = addDialog.getByRole("button", { name: "Retry" });
		await retry.focus();
		await retry.evaluate((element) => { (element as HTMLElement).click(); (element as HTMLElement).click(); });
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await retry.getAttribute("aria-disabled")).toBe("true");
		expect(listReads).toBe(3);
		releaseLists.resolve();
		const newList = addDialog.getByRole("button", { name: "New list" });
		await newList.waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "New list");
		expect(await newList.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		release.resolve();
		releaseLists.resolve();
		await browser.close();
		server.stop(true);
	}
}, 900_000);
