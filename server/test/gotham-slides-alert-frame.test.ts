import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("the Delete deck confirmation stays inside short and narrow windows", async () => {
	const root = `${import.meta.dir}/../..`;
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))!.text();
	const css = (await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) + (await Bun.file(`${root}/web/gotham/gotham.css`).text()) + (await Bun.file(`${root}/web/gotham/slides.css`).text());
	const deck = { id: "deck-a", title: "A very long community briefing deck title that has to wrap inside the confirmation dialog", slides: [{ id: "s", kind: "text", title: "Opening", body: "" }], revision: 0 };
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
			if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 676 } });
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		for (const [width, height] of [
			[1157, 676],
			[320, 120],
			[200, 120],
			[160, 96],
		]) {
			await page.setViewportSize({ width, height });
			await page.getByRole("button", { name: "Decks", exact: true }).click();
			await page.getByRole("menuitem", { name: "Delete deck", exact: true }).click();
			const dialog = page.getByRole("alertdialog");
			await dialog.waitFor();
			await page.waitForFunction(() => !document.querySelector(".bp6-overlay-enter-active, .bp6-overlay-appear-active"));
			const box = (await dialog.boundingBox())!;
			expect(box.y).toBeGreaterThanOrEqual(0);
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.y + box.height).toBeLessThanOrEqual(height);
			expect(box.x + box.width).toBeLessThanOrEqual(width);
			expect(box.width).toBeLessThanOrEqual(400);
			const confirm = dialog.getByRole("button", { name: "Delete deck", exact: true });
			await confirm.focus();
			const button = (await confirm.boundingBox())!;
			expect(button.y).toBeGreaterThanOrEqual(box.y - 0.5);
			expect(button.y + button.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
			await page.keyboard.press("Escape");
			await dialog.waitFor({ state: "detached" });
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120000);
