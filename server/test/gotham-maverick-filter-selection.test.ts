import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

const withMaverick = async (check: (page: Page) => Promise<void>) => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-state.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing browser bundle");
	const js = await output.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objects/airports")) return Response.json({ data: Array.from({ length: 6 }, (_, i) => ({ __apiName: "airports", __primaryKey: String(i), __title: `Airport ${i}`, lat: 40, lon: -74 })) });
		if (path.includes("/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
		await page.route("https://**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
		await page.goto(`http://localhost:${server.port}/workspace/maverick`);
		await page.locator(".gx-mv-card-head").first().waitFor();
		await check(page);
	} finally {
		await browser.close();
		server.stop(true);
	}
};

test("legend and confidence filters keep the selected detection when it stays visible", () => withMaverick(async (page) => {
		const titles = async () => (await page.locator(".gx-mv-card-title").allTextContents()).map((t) => t.trim());
		const selected = async () => ({ title: (await page.locator(".gx-mv-card.gx-on .gx-mv-card-title").textContent())?.trim(), sub: (await page.locator(".gx-mv-card.gx-on .gx-mv-card-sub").textContent())?.trim() });
		const all = await titles();
		const last = all.length - 1;
		const lastLabel = all[last].replace(" detection", "");
		const earlier = all.slice(0, last).map((t) => t.replace(" detection", "")).find((l) => l !== lastLabel);
		if (!earlier) throw new Error("Fixture needs two classes");
		await page.locator(".gx-mv-card-head").nth(last).click();
		const before = await selected();
		await page.locator(".gx-mv-legend-row", { hasText: earlier }).locator("input[type='checkbox']").uncheck({ force: true });
		expect(await page.locator(".gx-mv-card-head").count()).toBeLessThan(all.length);
		expect(await selected()).toEqual(before);
		await page.locator(".gx-mv-legend-row", { hasText: earlier }).locator("input[type='checkbox']").check({ force: true });
		expect(await selected()).toEqual(before);
		await page.locator(".gx-mv-legend-row", { hasText: lastLabel }).locator("input[type='checkbox']").uncheck({ force: true });
		expect(await page.locator(".gx-mv-card.gx-on .gx-mv-badge").textContent()).toBe("1");
		await page.locator(".gx-mv-legend-row", { hasText: lastLabel }).locator("input[type='checkbox']").check({ force: true });
		const subs = await page.locator(".gx-mv-card-sub").allTextContents();
		const confidences = subs.map((s) => Number.parseInt(s, 10));
		const top = confidences.indexOf(Math.max(...confidences));
		await page.locator(".gx-mv-card-head").nth(top).click();
		const strongest = await selected();
		const handle = page.getByRole("slider", { name: "Min confidence" });
		await handle.focus();
		await handle.press("ArrowRight");
		const min = Number(await handle.getAttribute("aria-valuenow"));
		expect(min).toBeGreaterThan(0);
		expect(Math.max(...confidences) / 100).toBeGreaterThanOrEqual(min);
		expect(await page.locator(".gx-mv-card-head").count()).toBe(confidences.filter((c) => c / 100 >= min).length);
		expect(await selected()).toEqual(strongest);
}), 400000);

test("the Show filter keeps the current image and detection when it stays in the queue", async () => {
	await withMaverick(async (page) => {
		await page.locator(".gx-mv-thumb").nth(3).click();
		await page.locator(".gx-mv-card-head").nth(1).click();
		const image = await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label");
		const card = await page.locator(".gx-mv-card.gx-on .gx-mv-card-sub").textContent();
		await page.getByRole("button", { name: "All images", exact: true }).click();
		await page.getByRole("menuitem", { name: "Unreviewed", exact: true }).click();
		await page.locator(".bp6-popover").waitFor({ state: "hidden" });
		expect(await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label")).toBe(image);
		expect(await page.locator(".gx-mv-card.gx-on .gx-mv-card-sub").textContent()).toBe(card);
		await page.getByRole("button", { name: "Unreviewed", exact: true }).click();
		await page.getByRole("menuitem", { name: "Reviewed", exact: true }).click();
		await page.getByText("No images match this view").waitFor();
		await page.getByRole("button", { name: "Show all images" }).click();
		expect(await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label")).toBe("Airport 0");
	});
}, 400000);
