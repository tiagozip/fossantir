import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright-core";

let server: ReturnType<typeof Bun.serve>;
let browser: Browser;
let page: Page;

beforeAll(async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const type = { apiName: "people", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } }, country: { dataType: { type: "string" } } } };
	server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [type] });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example", country: "Norway" }, { __apiName: "people", __primaryKey: "two", name: "Other", country: "Canada" }, { __apiName: "people", __primaryKey: "three", name: "Third", country: "Norway" }], totalCount: "3" });
		if (path.startsWith("/gotham/api/")) return Response.json({ favorites: [], data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	browser = await chromium.launch();
	page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
	await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 60_000 });
}, 240_000);

afterAll(async () => {
	await page?.close();
	await browser?.close();
	server?.stop(true);
});

test("scope Escape then Enter cannot reopen during exit and scope works after reopening", async () => {
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
	await page.locator(".gx-oe-card").first().waitFor();
	const scope = page.getByRole("button", { name: "Search scope", exact: true });
	const menu = page.locator(".gx-oe-scope-menu");
	await page.clock.install();
	for (let round = 0; round < 5; round++) {
		await scope.click();
		const other = menu.getByRole("menuitem", { name: /Other/ });
		await other.waitFor();
		await other.focus();
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden", timeout: 3000 });
		await scope.click();
		await other.waitFor();
		await other.focus();
		await page.clock.pauseAt(new Date(Date.now() + 1000));
		await page.keyboard.press("Escape");
		expect(await menu.evaluate((node) => node.closest<HTMLElement>(".bp6-portal")?.inert)).toBe(true);
		expect(await scope.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		expect(await scope.innerText()).toBe("All");
		await page.clock.resume();
		await menu.waitFor({ state: "hidden", timeout: 3000 });
		expect(await scope.innerText()).toBe("All");
	}
	await scope.click();
	await menu.getByRole("menuitem", { name: /Other/ }).click();
	await menu.waitFor({ state: "hidden" });
	expect(await scope.innerText()).toBe("Other");
}, 240_000);
