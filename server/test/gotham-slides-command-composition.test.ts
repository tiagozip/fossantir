import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("focused deck commands ignore composing activation keys", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "one", kind: "text", title: "Overview", body: "Notes" }] };
	const writes: string[] = [];
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (request.method !== "GET") writes.push(`${request.method} ${path}`);
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		for (const [triggerName, itemName] of [["Decks", "Delete deck"], ["Export", "PowerPoint (.pptx)"]]) {
			const trigger = page.getByRole("button", { name: triggerName, exact: true });
			await trigger.click();
			const item = page.getByRole("menuitem", { name: itemName, exact: true });
			await item.focus();
			for (const key of ["Home", "End", "ArrowUp", "ArrowDown"]) {
				await item.evaluate((node, value) => node.dispatchEvent(new KeyboardEvent("keydown", { key: value, keyCode: 229, bubbles: true, cancelable: true })), key);
				expect(await item.evaluate((node) => node === document.activeElement)).toBe(true);
			}
			for (const key of ["Enter", " "]) {
				await item.evaluate((node, value) => {
					node.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, isComposing: true }));
					node.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true, isComposing: true }));
				}, key);
				expect(await trigger.getAttribute("aria-expanded")).toBe("true");
				expect(await page.getByRole("alertdialog").count()).toBe(0);
				expect(writes).toEqual([]);
			}
			await item.evaluate((node) => {
				node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }));
				node.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }));
			});
			expect(await trigger.getAttribute("aria-expanded")).toBe("true");
			expect(await page.getByRole("alertdialog").count()).toBe(0);
			expect(writes).toEqual([]);
			await item.evaluate((node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true })));
			expect(await trigger.getAttribute("aria-expanded")).toBe("true");
			await page.keyboard.press("Escape");
			await page.waitForFunction(() => !document.querySelector('button[aria-expanded="true"]'));
		}
		await page.locator(".gx-sl-section").first().click({ button: "right" });
		const duplicate = page.getByRole("menuitem", { name: "Duplicate slide", exact: true });
		await duplicate.focus();
		await duplicate.evaluate((node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true })));
		expect(await duplicate.isVisible()).toBe(true);
		await duplicate.evaluate((node) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true }));
			node.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true, cancelable: true, isComposing: true }));
		});
		expect(await duplicate.isVisible()).toBe(true);
		expect(await page.locator(".gx-sl-section").count()).toBe(1);
		expect(writes).toEqual([]);
		await page.keyboard.press("Escape");
		await duplicate.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete deck", exact: true }).press("Enter");
		await page.getByRole("alertdialog").waitFor();
		expect(writes).toEqual([]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
