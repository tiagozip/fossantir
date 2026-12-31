import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("delete confirmation announces its name and destructive consequences", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: [{ id: "one", kind: "text", title: "Overview", body: "Notes" }] };
	const css = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	let deletes = 0;
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (request.method === "DELETE") deletes += 1;
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		return new Response('<html><head><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		const decks = page.getByRole("button", { name: "Decks", exact: true });
		await decks.click();
		await page.getByRole("menuitem", { name: "Delete deck", exact: true }).click();
		const dialog = page.getByRole("alertdialog");
		await dialog.waitFor();
		expect(await page.getByRole("alertdialog", { name: "Delete deck", exact: true }).count()).toBe(1);
		const description = await dialog.evaluate((node) => document.getElementById(node.getAttribute("aria-describedby") || "")?.textContent);
		expect(description).toBe('Delete "Harbor briefing" and all of its slides? This can\'t be undone.');
		expect(await dialog.getAttribute("aria-modal")).toBe("true");
		await page.waitForFunction(() => document.activeElement?.textContent === "Cancel");
		const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
		for (const name of ["Cancel", "Delete deck"]) {
			const action = dialog.getByRole("button", { name, exact: true });
			for (const key of ["Enter", " "]) {
				for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
					await action.focus();
					await action.evaluate((node, { value, init }) => {
						node.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
						node.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true, ...init }));
					}, { value: key, init: composition });
					expect(await action.evaluate((node) => node.classList.contains("bp6-active"))).toBe(false);
					expect(await action.evaluate((node) => document.activeElement === node)).toBe(true);
					await action.evaluate((node, { value, init }) => {
						node.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
						node.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...init }));
						node.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true, ...init }));
						node.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true }));
					}, { value: key, init: composition });
					expect(await action.evaluate((node) => node.closest(".bp6-overlay")?.classList.contains("bp6-overlay-open"))).toBe(true);
					expect(await action.evaluate((node) => node.classList.contains("bp6-active"))).toBe(false);
					expect(await action.evaluate((node) => document.activeElement === node)).toBe(true);
				}
			}
		}
		for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
			await cancel.evaluate((node, init) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init })), composition);
			expect(await cancel.evaluate((node) => node.closest(".bp6-overlay")?.classList.contains("bp6-overlay-open"))).toBe(true);
		}
		expect(deletes).toBe(0);
		await cancel.press("Space");
		await dialog.waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Decks");
		expect(deletes).toBe(0);
		await decks.press("Enter");
		await page.getByRole("menuitem", { name: "Delete deck", exact: true }).click();
		await cancel.waitFor();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Decks");
		expect(deletes).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
