import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("deleting the final slide persists an empty deck and a replacement can be saved", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/slides.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const deck = { id: "deck-a", title: "Harbor readiness briefing for the northern maritime logistics response cell", slides: [{ id: "s1", kind: "text", title: "Overview", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") Object.assign(deck, await req.json());
			return Response.json(deck);
		}
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.getByRole("button", { name: "Delete slide", exact: true }).click();
		await page.getByText("Empty deck", { exact: true }).waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		expect(deck.slides).toEqual([]);
		expect(await page.getByRole("button", { name: "Present", exact: true }).isDisabled()).toBe(true);
		await page.getByRole("button", { name: "Hide form", exact: true }).click();
		const preview = page.getByRole("region", { name: "Slide preview" });
		const emptyHeading = preview.getByRole("heading", { name: "Empty deck", exact: true });
		await emptyHeading.waitFor({ timeout: 2_000 });
		expect(await emptyHeading.evaluate((node) => getComputedStyle(node).color)).toBe("rgb(28, 33, 39)");
		expect(await preview.getByText("Add a text slide or an object slide.").evaluate((node) => getComputedStyle(node).color)).toBe("rgb(64, 72, 84)");
		expect(await page.getByRole("heading", { name: "Empty deck", exact: true }).count()).toBe(1);
		expect(await page.getByRole("button", { name: "Present", exact: true }).isDisabled()).toBe(true);
		for (const width of [1157, 600, 320, 200]) {
			await page.setViewportSize({ width, height: 480 });
			const bounds = await preview.evaluate((node) => {
				const state = node.querySelector(".bp6-non-ideal-state");
				const box = state?.getBoundingClientRect();
				const host = node.getBoundingClientRect();
				return { inside: Boolean(box && box.left >= host.left - 1 && box.right <= host.right + 1), overflow: Boolean(state && state.scrollWidth > state.clientWidth + 1) };
			});
			expect(bounds).toEqual({ inside: true, overflow: false });
		}
		await page.setViewportSize({ width: 200, height: 480 });
		await page.getByRole("button", { name: "Decks", exact: true }).focus();
		await page.keyboard.press("Enter");
		const longDeck = page.getByRole("menuitem", { name: deck.title, exact: true });
		await longDeck.waitFor();
		const menuBox = await page.locator(".bp6-popover-content").boundingBox();
		expect(menuBox ? menuBox.x >= 0 && menuBox.x + menuBox.width <= 201 : false).toBe(true);
		await page.keyboard.press("Escape");
		await page.setViewportSize({ width: 1157, height: 480 });
		await page.getByRole("button", { name: "Show form", exact: true }).click();
		expect(await page.getByRole("region", { name: "Slide fields" }).getByRole("heading", { name: "Empty deck", exact: true }).isVisible()).toBe(true);
		expect(await page.getByRole("region", { name: "Slide preview" }).getByRole("heading", { name: "Empty deck", exact: true }).count()).toBe(0);
		await page.getByRole("button", { name: "Hide form", exact: true }).click();
		await page.getByRole("button", { name: "Add text slide", exact: true }).click();
		expect(await page.getByRole("heading", { name: "Empty deck", exact: true }).count()).toBe(0);
		await page.getByRole("button", { name: "Show form", exact: true }).click();
		await page.locator("#gx-sl-f-title").fill("Replacement");
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		expect(deck.slides).toHaveLength(1);
		expect(deck.slides[0].title).toBe("Replacement");
		await page.reload();
		await page.locator("#gx-sl-f-title").waitFor();
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Replacement");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
