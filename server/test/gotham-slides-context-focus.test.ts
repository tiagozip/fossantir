import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Slides context menu starts on its first enabled command and dismisses to the invoking row", async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(built.success).toBe(true);
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await built.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: ["Overview", "Review"].map((title, index) => ({ id: `s${index}`, kind: "text", title, body: "Notes" })) };
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/?deck=deck-a`);
		const row = page.locator(".gx-sl-section").first();
		await row.focus();
		await row.click({ button: "right" });
		const duplicate = page.getByRole("menuitem", { name: "Duplicate slide", exact: true });
		await duplicate.waitFor();
		await page.keyboard.press("ArrowDown");
		expect(await page.locator(".gx-sl-section.gx-active").textContent()).toContain("Overview");
		const moveDown = page.getByRole("menuitem", { name: "Move down", exact: true });
		expect(await moveDown.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.waitForTimeout(150);
		expect(await moveDown.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.keyboard.press("Escape");
		expect(await row.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.keyboard.press("Tab");
		await duplicate.waitFor({ state: "hidden" });
		expect(await page.locator(".gx-sl-section").nth(1).evaluate((element) => document.activeElement === element)).toBe(true);
		await row.click({ button: "right" });
		await page.locator("#gx-sl-f-title").focus();
		await page.waitForTimeout(200);
		expect(await page.locator("#gx-sl-f-title").evaluate((element) => document.activeElement === element)).toBe(true);
		await page.keyboard.press("Escape");
		await duplicate.waitFor({ state: "hidden" });
		expect(await page.locator("#gx-sl-f-title").evaluate((element) => document.activeElement === element)).toBe(true);
		await page.getByRole("button", { name: "Thumbnails", exact: true }).click();
		const thumbnail = page.getByRole("button", { name: "Slide 1", exact: true });
		await thumbnail.focus();
		await thumbnail.click({ button: "right" });
		await page.waitForFunction(() => document.activeElement?.textContent?.includes("Duplicate slide"));
		await page.keyboard.press("Escape");
		expect(await thumbnail.evaluate((element) => document.activeElement === element)).toBe(true);
		const preview = page.getByRole("region", { name: "Slide preview" });
		await page.locator("#gx-sl-f-title").focus();
		await page.locator(".gx-sl-frame").first().click({ button: "right" });
		await page.waitForFunction(() => document.activeElement?.textContent?.includes("Duplicate slide"));
		await page.keyboard.press("Escape");
		expect(await preview.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
