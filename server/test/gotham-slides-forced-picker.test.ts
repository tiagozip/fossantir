import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("related picker active result stays visible in forced colors", async () => {
	const root = `${import.meta.dir}/../..`;
	const result = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-related.tsx`], target: "browser" });
	expect(result.success).toBe(true);
	const js = await result.outputs[0].text();
	const css = (await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) + (await Bun.file(`${root}/web/gotham/gotham.css`).text()) + (await Bun.file(`${root}/web/gotham/slides.css`).text());
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/compass/api/search") return Response.json([{ result: { rid: "map-a", type: "gaia-map", name: "Harbor operations" } }, { result: { rid: "map-b", type: "gaia-map", name: "Harbor docks" } }]);
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div class="gx-sl"><div id="root"></div></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.emulateMedia({ forcedColors: "active" });
		await page.goto(`http://127.0.0.1:${server.port}`);
		await page.getByRole("button", { name: "Add related map" }).click();
		const search = page.getByRole("combobox", { name: "Search related maps" });
		await page.getByRole("option", { name: /Harbor docks/ }).waitFor();
		await search.press("ArrowDown");
		const outline = (name: RegExp) =>
			page.getByRole("option", { name }).evaluate((node) => {
				const style = getComputedStyle(node);
				return style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0;
			});
		expect(await page.getByRole("option", { name: /Harbor operations/ }).getAttribute("aria-selected")).toBe("true");
		expect(await outline(/Harbor operations/)).toBe(true);
		expect(await outline(/Harbor docks/)).toBe(false);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
