import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("tab closes the result context menu and keeps moving through the list", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const url = new URL(request.url);
			const path = url.pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "first", title: "First review", body: "North.", annotations: [] }, { id: "second", title: "Second review", body: "South.", annotations: [{ id: "south", start: 0, end: 5, text: "South", links: [{ type: "Supplier", pk: "south", title: "South supplier" }] }] }, { id: "third", title: "Third review", body: "See Second review.", annotations: [] }, { id: "fourth", title: "Fourth review", body: "West.", annotations: [], source: "Supplier/west" }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>'.replace('id="root"', url.searchParams.has("public") ? 'id="root" data-public-token="fixture"' : 'id="root"'), { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 600 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const results = page.locator(".gx-br-result");
		const menu = page.locator(".gx-br-result-menu .bp6-menu");
		const command = page.getByRole("menuitem", { name: "Search using title" });
		await results.nth(2).waitFor();
		const focusedTitle = () => page.evaluate(() => document.activeElement?.querySelector(".gx-br-result-title")?.textContent ?? document.activeElement?.tagName);

		await results.first().focus();
		for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
			const unhandled = await results.first().evaluate((row, init) => row.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true, ...init })), init);
			expect(unhandled).toBe(true);
			expect(await focusedTitle()).toBe("First review");
		}
		await page.keyboard.press("End");
		expect(await focusedTitle()).toBe("Fourth review");
		await page.keyboard.press("Home");
		expect(await focusedTitle()).toBe("First review");

		for (const [key, expected] of [["Tab", "Third review"], ["Shift+Tab", "First review"]] as const) {
			await results.nth(1).focus();
			await page.keyboard.press("Shift+F10");
			await command.waitFor();
			await page.keyboard.press("End");
			expect(await page.getByRole("menuitem", { name: "Copy link" }).evaluate((item) => item === document.activeElement)).toBe(true);
			await page.keyboard.press("Home");
			expect(await page.getByRole("menuitem", { name: "Open in new tab" }).evaluate((item) => item === document.activeElement)).toBe(true);
			await page.keyboard.press(key);
			await menu.waitFor({ state: "detached" });
			expect(await focusedTitle()).toBe(expected);
			expect(await page.locator(".bp6-overlay-open").count()).toBe(0);
			await results.first().click();
			expect(await page.locator(".gx-br-objtitle").textContent()).toBe("First review");
		}

		await results.nth(1).focus();
		await page.keyboard.press("Shift+F10");
		await command.waitFor();
		const firstCommand = page.getByRole("menuitem", { name: "Open in new tab" });
		for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
			const unhandled = await firstCommand.evaluate((item, init) => item.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true, ...init })), init);
			expect(unhandled).toBe(true);
			expect(await firstCommand.evaluate((item) => item === document.activeElement)).toBe(true);
			await firstCommand.evaluate((item, init) => item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init })), init);
			expect(await menu.isVisible()).toBe(true);
			expect(await firstCommand.evaluate((item) => item === document.activeElement)).toBe(true);
		}
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "detached" });
		expect(await focusedTitle()).toBe("Second review");

		const mode = page.getByLabel("Keyword match mode");
		await mode.selectOption("title only");
		await page.getByRole("button", { name: "Pick types" }).click();
		await page.getByRole("menuitemcheckbox", { name: "Object", exact: true }).click();
		await page.keyboard.press("Escape");
		await results.nth(1).click({ button: "right" });
		await command.click();
		expect(await results.locator(".gx-br-result-title").allTextContents()).toEqual(["Second review", "Third review"]);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Second review");
		expect(await mode.inputValue()).toBe("title only");
		await page.getByRole("button", { name: "Search", exact: true }).click();
		await page.getByText("No matching documents.", { exact: true }).waitFor();

		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser?public`);
		await results.first().waitFor();
		expect(await page.getByRole("button", { name: "Pick types" }).count()).toBe(0);
		await page.evaluate(() => {
			for (const detail of ["new", "save"]) window.dispatchEvent(new CustomEvent("gotham:command", { detail }));
		});
		expect(await page.getByRole("dialog", { name: "New document" }).count()).toBe(0);
		const nativeMenuAllowed = await results.first().evaluate((row) => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })));
		expect(nativeMenuAllowed).toBe(true);
		expect(await menu.count()).toBe(0);
		const body = page.locator(".gx-br-body");
		await body.evaluate((node) => {
			const range = document.createRange();
			range.selectNodeContents(node.querySelector(":scope > span") ?? node);
			getSelection()?.removeAllRanges();
			getSelection()?.addRange(range);
			node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});
		const nativeKeys = await body.evaluate((node) => ["t", "Escape"].map((key) => node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))));
		expect(nativeKeys).toEqual([true, true]);
		expect(await page.evaluate(() => getSelection()?.toString())).toBe("North.");
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByText("No tags yet.", { exact: true }).waitFor({ timeout: 3000 });
		await results.nth(1).click();
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.getByText("South supplier", { exact: true }).waitFor();
		expect(await page.locator(".gx-br-tags .bp6-tag-remove").count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
