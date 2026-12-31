import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Home type cards highlight matched search syntax without highlighting negated terms", async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const type = { apiName: "rides", displayName: "Ride", pluralDisplayName: "Rides", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } };
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [type] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "rides", __primaryKey: "1", name: "Ride" }], totalCount: "1" });
		if (path.startsWith("/gotham/api/")) return Response.json({ favorites: [], data: [] });
		return new Response('<html class="bp6-dark"><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?q=Ri*`);
		const card = page.locator(".gx-oe-card");
		await card.first().waitFor();
		expect(await card.first().locator(".gx-oe-card-title .gx-oe-mark").allInnerTexts()).toEqual(["Rides"]);
		const search = page.getByRole("textbox", { name: "Search objects" });
		await search.fill("Ri* AND NOT taxi");
		await search.press("Enter");
		await page.waitForURL(/NOT/);
		expect(await card.first().locator(".gx-oe-card-title .gx-oe-mark").allInnerTexts()).toEqual(["Rides"]);
		await search.fill("NOT taxi");
		await search.press("Enter");
		await page.waitForFunction(() => new URLSearchParams(location.search).get("q") === "NOT taxi");
		expect(await card.first().locator(".gx-oe-card-title .gx-oe-mark").count()).toBe(0);
		expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
		await search.fill("Rid");
		await page.getByRole("listbox", { name: "Search suggestions" }).waitFor({ timeout: 5000 });
		expect(await search.getAttribute("aria-expanded")).toBe("true");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 60_000);
