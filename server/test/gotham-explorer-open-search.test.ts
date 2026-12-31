import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("filters saved explorations by title without reopening or refetching the menu", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const items = [
		{ id: "norway", title: "Norway customers", objectType: "people", path: [] },
		{ id: "winter", title: "Winter deliveries", objectType: "people", path: [] },
	];
	let reads = 0;
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "people", displayName: "Person", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } }] });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example" }], totalCount: "1" });
		if (path === "/gotham/api/v1/explorations") { reads++; return Response.json({ data: items }); }
		if (path.startsWith("/gotham/api/v1/explorations/")) return Response.json(items.find((item) => item.id === path.split("/").at(-1)));
		if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
		await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 15_000 });
		const trigger = page.getByRole("button", { name: "Explorations", exact: true });
		await trigger.click();
		const search = page.getByRole("textbox", { name: "Search explorations", exact: true });
		await search.waitFor({ timeout: 5000 });
		await page.getByRole("menuitem", { name: /Norway customers/ }).waitFor();
		await search.fill("WINTER");
		expect(await page.getByRole("menuitem", { name: /Norway customers/ }).count()).toBe(0);
		expect(await page.getByRole("menuitem", { name: /Winter deliveries/ }).count()).toBe(1);
		await search.fill("no matches");
		await page.getByRole("menuitem", { name: "No matching explorations" }).waitFor();
		await search.fill("");
		await search.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: /Norway customers/ }).evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: /Winter deliveries/ }).evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Home");
		expect(await page.getByRole("menuitem", { name: /Norway customers/ }).evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("End");
		expect(await page.getByRole("menuitem", { name: /Winter deliveries/ }).evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowUp");
		expect(await page.getByRole("menuitem", { name: /Norway customers/ }).evaluate((node) => node === document.activeElement)).toBe(true);
		await search.fill("norway");
		await search.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: /Norway customers/ }).evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await page.waitForURL("**/workspace/objectExplorer?exploration=norway");
		expect(reads).toBe(1);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await trigger.click();
		await search.waitFor();
		expect(await search.inputValue()).toBe("");
		await search.focus();
		for (const init of [{ isComposing: true }, { isComposing: false, keyCode: 229 }]) {
			await search.dispatchEvent("keydown", { key: "ArrowDown", code: "ArrowDown", bubbles: true, cancelable: true, ...init });
			expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
			await search.dispatchEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true, ...init });
			expect(await search.isVisible()).toBe(true);
			expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
		}
		await page.setViewportSize({ width: 1161, height: 653 });
		for (const key of ["Enter", "Tab", "Shift+Tab"]) {
			await search.fill("winter");
			await search.press("ArrowDown");
			await page.keyboard.press("Escape");
			await page.keyboard.press(key);
			await search.waitFor({ state: "hidden", timeout: 10_000 });
			await page.waitForFunction(() => !document.querySelector<HTMLElement>(".gx-xp-open-portal")?.inert, undefined, { timeout: 10_000 });
			expect(new URL(page.url()).searchParams.get("exploration")).toBe("norway");
			expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal") || document.activeElement === document.body)).toBe(false);
			await trigger.click();
			await search.waitFor({ timeout: 10_000 });
		}
		for (const width of [480, 320]) {
			await page.setViewportSize({ width, height: 360 });
			const bounds = await search.boundingBox();
			if (!bounds) throw new Error("Missing open search input");
			expect(bounds.x).toBeGreaterThanOrEqual(0);
			expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
