import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps type picker focus after toggling a checkbox by keyboard", async () => {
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
		const trigger = page.getByRole("button", { name: "Pick types" });
		await trigger.focus();
		await page.keyboard.press("Enter");
		const document = page.getByRole("menuitemcheckbox", { name: "Document", exact: true });
		const object = page.getByRole("menuitemcheckbox", { name: "Object", exact: true });
		await document.waitFor();
		await document.focus();
		await page.keyboard.press("Enter");
		expect(await document.getAttribute("aria-checked")).toBe("true");
		await page.waitForFunction(() => window.document.activeElement?.getAttribute("role") === "menuitemcheckbox");
		expect(await document.evaluate((element) => window.document.activeElement === element)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await object.evaluate((element) => window.document.activeElement === element)).toBe(true);
		const closingObject = await object.elementHandle();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await closingObject?.dispatchEvent("click");
		await document.waitFor({ state: "hidden" });
		await page.waitForFunction(() => window.document.activeElement?.getAttribute("aria-label") === "Pick types");
		expect(await trigger.evaluate((element) => window.document.activeElement === element)).toBe(true);
		expect(await page.locator(".bp6-tag").allInnerTexts()).toEqual(["Document"]);
		await trigger.click();
		await document.waitFor();
		await document.focus();
		await page.keyboard.press("Escape");
		await trigger.click();
		await object.waitFor();
		await object.click();
		expect(await object.getAttribute("aria-checked")).toBe("true");
		const chipBounds = await page.locator(".gx-br-filters .bp6-tag").evaluateAll((elements) => elements.map((element) => { const r = element.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; }));
		for (const [index, chip] of chipBounds.entries()) for (const other of chipBounds.slice(index + 1)) expect(chip.right <= other.left || other.right <= chip.left || chip.bottom <= other.top || other.bottom <= chip.top).toBe(true);
		await trigger.click();
		await object.waitFor({ state: "hidden" });
		await trigger.click();
		await document.click();
		expect(await document.getAttribute("aria-checked")).toBe("false");
		await trigger.click();
		await document.waitFor({ state: "hidden" });
		expect(await document.count()).toBe(0);
		await trigger.focus();
		await page.keyboard.press("Enter");
		await document.waitFor();
		await document.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => window.document.activeElement?.getAttribute("role") === "menuitemcheckbox");
		const keyword = page.getByRole("textbox", { name: "Keyword" });
		await keyword.click();
		await document.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await keyword.evaluate((element) => window.document.activeElement === element)).toBe(true);
		await trigger.click();
		await document.waitFor();
		await document.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => window.document.activeElement?.getAttribute("role") === "menuitemcheckbox")).toBe(false);
		expect(await page.evaluate(() => !!window.document.activeElement?.closest(".gx-br-type-menu"))).toBe(false);
		await document.waitFor({ state: "hidden" });
		await trigger.click();
		await document.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Shift+Tab");
		const typeInput = page.locator(".gx-br-filters .bp6-tag-input input");
		expect(await typeInput.evaluate((element) => window.document.activeElement === element)).toBe(true);
		await document.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await typeInput.evaluate((element) => window.document.activeElement === element)).toBe(true);
		await trigger.click();
		await document.focus();
		await page.keyboard.press("Escape");
		await trigger.evaluate((element) => (element as HTMLButtonElement).click());
		await typeInput.evaluate((element) => {
			(element as HTMLInputElement).focus();
			element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		});
		await document.waitFor({ state: "hidden" });
	} finally {
		await browser.close();
		server.stop(true);
	}
});
