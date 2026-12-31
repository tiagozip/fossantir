import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("slides menu items show active and focus cues in forced colors", async () => {
	const root = `${import.meta.dir}/../..`;
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const css = (await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) + (await Bun.file(`${root}/web/gotham/gotham.css`).text()) + (await Bun.file(`${root}/web/gotham/slides.css`).text());
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "s-a", kind: "text", title: "Overview", body: "Notes" }], updatedAt: "2026-01-01T00:00:00Z" };
	const other = { id: "deck-b", title: "Other", slides: [], updatedAt: "2026-01-01T00:00:00Z" };
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck, other] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.emulateMedia({ forcedColors: "active" });
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		const decks = page.getByRole("button", { name: "Decks", exact: true });
		await decks.focus();
		await decks.press("Enter");
		const cue = (name: string) =>
			page.getByRole("menuitem", { name }).evaluate((node) => {
				const style = getComputedStyle(node);
				return (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0) || (style.borderLeftStyle !== "none" && Number.parseFloat(style.borderLeftWidth) > 0);
			});
		await page.waitForFunction(() => document.activeElement?.textContent === "Briefing", undefined, { timeout: 5000 });
		expect(await cue("Briefing")).toBe(true);
		expect(await cue("Other")).toBe(false);
		await page.keyboard.press("ArrowDown");
		await page.waitForFunction(() => document.activeElement?.textContent === "Other");
		expect(await cue("Other")).toBe(true);
		await page.keyboard.press("Escape");
		await page.evaluate(() => document.body.classList.add("bp6-focus-disabled"));
		await decks.click();
		await page.getByRole("menuitem", { name: "Briefing" }).waitFor();
		expect(await cue("Briefing")).toBe(true);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			expect(await page.locator(".gx-sl-decks-menu").evaluate((node) => {
				const elements = [node, node.parentElement, node.closest(".bp6-popover")].filter(Boolean) as Element[];
				return elements.some((element) => {
					const style = getComputedStyle(element);
					return (style.borderTopStyle !== "none" && Number.parseFloat(style.borderTopWidth) >= 1 && style.borderTopColor !== style.backgroundColor) || (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) >= 1 && style.outlineColor !== style.backgroundColor);
				});
			})).toBe(true);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
