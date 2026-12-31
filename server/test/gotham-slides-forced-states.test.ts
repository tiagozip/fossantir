import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("slides selected and hover states stay visible in forced colors", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = (await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) + (await Bun.file(`${root}/web/gotham/gotham.css`).text()) + (await Bun.file(`${root}/web/gotham/slides.css`).text());
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "one", kind: "text", title: "Situation", body: "Body" }, { id: "two", kind: "text", title: "Mission", body: "" }] };
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json({ ...deck, updatedAt: new Date().toISOString() });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 676 } });
		for (const colorScheme of ["light", "dark"] as const) {
		await page.emulateMedia({ forcedColors: "active", colorScheme });
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator(".gx-sl-section.gx-active").waitFor();
		await page.mouse.move(1100, 650);
		const edge = (selector: string) =>
			page.locator(selector).first().evaluate((node) => {
				const style = getComputedStyle(node);
				const sides = ["Top", "Right", "Bottom", "Left"] as const;
				const border = sides.some((side) => style.getPropertyValue(`border-${side.toLowerCase()}-style`) !== "none" && Number.parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0);
				const outline = style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0;
				return { border, outline, borderColor: style.borderLeftColor, outlineColor: style.outlineColor };
			});
		await page.evaluate(() => document.body.classList.add("bp6-focus-disabled"));
		await page.locator(".gx-sl-section.gx-active").focus();
		const active = await edge(".gx-sl-section.gx-active");
		const idle = await edge(".gx-sl-section:not(.gx-active)");
		expect(active.border || active.outline).toBe(true);
		expect(idle.border || idle.outline).toBe(false);
		await page.locator(".gx-sl-title").click();
		await page.locator(".gx-sl-title.bp6-editable-text-editing").waitFor();
		expect(await page.locator(".gx-sl-title").evaluate((node) => {
			const before = getComputedStyle(node, "::before");
			return before.outlineStyle !== "none" && Number.parseFloat(before.outlineWidth) > 0;
		})).toBe(true);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		await page.evaluate(() => document.body.classList.remove("bp6-focus-disabled"));
		for (const selector of ["#gx-sl-f-title", "#gx-sl-f-body"]) {
			await page.locator(selector).focus();
			expect(await page.locator(selector).evaluate((node) => {
				const style = getComputedStyle(node);
				return { visible: style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) >= 2, contrast: style.outlineColor !== style.backgroundColor };
			})).toEqual({ visible: true, contrast: true });
		}
		await page.getByRole("button", { name: "Thumbnails" }).click();
		await page.locator(".gx-sl-thumb.gx-active").waitFor();
		const activeThumb = await edge(".gx-sl-thumb.gx-active");
		const idleThumb = await edge(".gx-sl-thumb:not(.gx-active)");
		expect(activeThumb.borderColor).not.toBe(idleThumb.borderColor);
		await page.locator(".gx-sl-section:not(.gx-active)").first().hover();
		const hovered = await edge(".gx-sl-section:not(.gx-active)");
		expect(hovered.border || hovered.outline).toBe(true);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
