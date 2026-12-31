import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("slide toolbar buttons show tooltips on hover without changing the group layout", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/slides.css", "web/gotham/slides-tooltip.css"].map((path) => Bun.file(`${import.meta.dir}/../../${path}`).text()))).join("\n");
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "s-a", kind: "object", title: "Slide A", body: "", object: { type: "Person", pk: "p1", title: "Ada", props: [["Name", "Ada"]] } }, { id: "s-b", kind: "text", title: "Slide B", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		const remove = page.getByRole("button", { name: "Delete slide", exact: true });
		const box = await remove.boundingBox();
		expect(box?.height).toBeGreaterThan(20);
		await remove.hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "Delete slide" }).waitFor({ timeout: 5000 });
		expect(await page.locator(".bp6-tooltip").count()).toBe(1);
		await remove.focus();
		await remove.evaluate((node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true })));
		expect(await page.locator(".bp6-tooltip").count()).toBe(1);
		await remove.evaluate((node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true })));
		await page.waitForTimeout(200);
		expect(await page.locator(".bp6-tooltip").count()).toBe(1);
		await page.keyboard.press("Escape");
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		expect(await remove.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.mouse.move(5, 400);
		await remove.hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "Delete slide" }).waitFor({ timeout: 5000 });
		await page.getByRole("button", { name: "Move slide down", exact: true }).hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "Move slide down" }).waitFor({ timeout: 5000 });
		await page.mouse.move(5, 400);
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		const dossier = page.getByRole("button", { name: "Open in Dossier", exact: true });
		await dossier.hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "Open in Dossier" }).waitFor({ timeout: 5000 });
		await page.mouse.move(5, 400);
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		await remove.focus();
		await page.waitForTimeout(500);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		expect(await remove.boundingBox()).toEqual(box);
		const down = page.getByRole("button", { name: "Move slide down", exact: true });
		await down.hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "Move slide down" }).waitFor();
		await down.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Move slide up");
		expect(await down.isDisabled()).toBe(true);
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Move slide down");
		expect(await down.isEnabled()).toBe(true);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		await page.mouse.move(5, 400);
		await down.hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "Move slide down" }).waitFor();
		await page.locator("#gx-sl-f-title").focus();
		for (const legacy of [false, true]) {
			await page.locator("#gx-sl-f-title").evaluate((node, fallback) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: fallback ? 229 : 27, isComposing: !fallback, bubbles: true, cancelable: true })), legacy);
			await page.waitForTimeout(200);
			expect(await page.locator(".bp6-tooltip").count()).toBe(1);
		}
		await page.keyboard.press("Escape");
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
	} finally {
		await browser.close();
		server.stop(true);
	}
});
