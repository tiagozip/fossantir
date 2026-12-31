import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("home controls and headings remain inside very narrow viewports", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const title = `Home report ${"UnbrokenTitle".repeat(30)}`;
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(build.outputs[0], { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers") return Response.json({ data: [{ id: "report", title, objects: ["thing/first"], content: [], updatedAt: "2026-11-01T00:00:00Z" }] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const width of [320, 240, 200]) {
			await page.setViewportSize({ width, height: 701 });
			await page.goto(`${server.url}workspace/dossier`);
			await page.locator(".gx-ds-home-row").waitFor();
			const bounds = await page.evaluate(() => {
				const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
				const home = document.querySelector<HTMLElement>(".gx-dossier-home")!;
				const head = rect(".gx-ds-home-head");
				const button = [...document.querySelectorAll("button")].find((element) => element.textContent?.includes("New dossier"))!.getBoundingClientRect();
				const input = rect(".gx-dossier-home-inner .bp6-input-group");
				const objectSearch = rect(".gx-object-search");
				const row = rect(".gx-ds-home-row");
				return { page: document.documentElement.scrollWidth, homeClient: home.clientWidth, homeScroll: home.scrollWidth, headRight: head.right, buttonLeft: button.left, buttonRight: button.right, inputLeft: input.left, inputRight: input.right, searchRight: objectSearch.right, rowRight: row.right };
			});
			expect(bounds.page).toBe(width);
			expect(bounds.homeScroll).toBe(bounds.homeClient);
			expect(bounds.buttonLeft).toBeGreaterThanOrEqual(0);
			expect(bounds.buttonRight).toBeLessThanOrEqual(width);
			expect(bounds.inputLeft).toBeGreaterThanOrEqual(0);
			expect(bounds.inputRight).toBeLessThanOrEqual(width);
			expect(bounds.searchRight).toBeLessThanOrEqual(width);
			expect(bounds.rowRight).toBeLessThanOrEqual(width);
			expect(bounds.headRight).toBeLessThanOrEqual(width);
		}
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
