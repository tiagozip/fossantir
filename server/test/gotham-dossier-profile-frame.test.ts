import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("keeps profile cards reachable in a short narrow frame", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const js = await build.outputs.find((out) => out.path.endsWith(".js"))?.text();
	const css = (await Promise.all([
		"node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css",
	].map((path) => Bun.file(path).text()))).join("\n");
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-shell"><header class="gx-bar gx-bar-dossier"></header><main id="root" style="flex:1;min-height:0"></main></div><script type="module" src="/app.js"></script></body></html>`, { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 300 } });
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/test", (route) => route.fulfill({ json: { __apiName: "inv_people", __primaryKey: "test", name: "Frame example", city: "Brussels" } }));
		await page.goto(`http://localhost:${server.port}/workspace/dossier?object=inv_people/test`);
		const heading = page.getByRole("heading", { name: "Properties", exact: true });
		await heading.waitFor();
		await heading.scrollIntoViewIfNeeded();
		const bounds = await heading.boundingBox();
		if (!bounds) throw new Error("Missing properties header");
		expect(bounds.y).toBeGreaterThanOrEqual(32);
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(300);
		const card = await page.locator(".gx-ov-props").boundingBox();
		expect(card?.width).toBeGreaterThanOrEqual(240);
		expect(await page.locator(".gx-ov-scroll").evaluate((el) => el.clientHeight)).toBeGreaterThan(80);
		expect(await page.locator(".gx-ov").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
		const menu = page.getByRole("button", { name: "More actions", exact: true });
		await menu.scrollIntoViewIfNeeded();
		await menu.click();
		expect(await page.getByRole("menuitem", { name: "Copy link", exact: true }).isVisible()).toBe(true);
		await page.keyboard.press("Escape");
		await heading.scrollIntoViewIfNeeded();
		expect((await heading.boundingBox())?.y).toBeLessThan(300);
		const collapse = page.getByRole("button", { name: "Collapse sections", exact: true });
		await collapse.scrollIntoViewIfNeeded();
		await collapse.click();
		const collapsed = await page.locator(".gx-ov-nav").boundingBox();
		expect(collapsed?.width).toBe(320);
		expect(await page.getByRole("button", { name: "Expand sections", exact: true }).isVisible()).toBe(true);
		await page.getByRole("button", { name: "Expand sections", exact: true }).click();
		expect(await page.getByRole("tab", { name: "Overview" }).isVisible()).toBe(true);
		for (const height of [401, 481, 600]) {
			await page.setViewportSize({ width: 240, height });
			await page.locator(".gx-ov").evaluate((el) => { el.scrollTop = 0; });
			const header = await page.locator(".gx-ov-head").boundingBox();
			if (!header) throw new Error("Missing profile header");
			await page.mouse.move(header.x + 8, header.y + 8);
			await page.mouse.wheel(0, 500);
			await page.waitForFunction(() => (document.querySelector(".gx-ov")?.scrollTop ?? 0) > 0);
			expect(await page.locator(".gx-ov").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
			expect((await heading.boundingBox())?.y).toBeLessThan(height);
		}
		for (const width of [801, 1000, 1165]) {
			await page.setViewportSize({ width, height: 170 });
			await page.locator(".gx-ov").evaluate((el) => { el.scrollTop = 0; });
			const header = await page.locator(".gx-ov-head").boundingBox();
			if (!header) throw new Error("Missing desktop profile header");
			await page.mouse.move(header.x + 8, header.y + 8);
			await page.mouse.wheel(0, 500);
			await page.waitForFunction(() => (document.querySelector(".gx-ov")?.scrollTop ?? 0) > 0);
			expect(await page.locator(".gx-ov").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
			await heading.scrollIntoViewIfNeeded();
			expect((await heading.boundingBox())?.y).toBeLessThan(170);
		}
		for (const width of [801, 900, 1000, 1165]) {
			await page.setViewportSize({ width, height: 701 });
			const frame = await page.locator(".gx-ov-head").evaluate((el) => {
				const more = el.querySelector('[aria-label="More actions"]');
				if (!more) throw new Error("Missing profile actions");
				return { width: el.clientWidth, scrollWidth: el.scrollWidth, right: more.getBoundingClientRect().right };
			});
			expect(frame.scrollWidth).toBe(frame.width);
			expect(frame.right).toBeLessThanOrEqual(width);
		}
	} finally {
		await browser.close();
		await server.stop(true);
	}
});
