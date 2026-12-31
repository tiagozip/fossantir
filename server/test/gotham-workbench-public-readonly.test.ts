import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("public boards expose navigation but no mutation controls", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const card = (id: string, title: string) => ({ id, title, type: "case", pk: id, stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] });
	let writes = 0;
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (request.method === "PUT" || request.method === "POST") writes++;
		if (path === "/gotham/api/v1/boards/one") return Response.json({ id: "one", name: "Cases", cards: [card("source", "Source case"), card("linked", "Existing case")] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [{ apiName: "related", displayName: "Related" }] });
		if (path.endsWith("/objects/case/source/links/related")) return Response.json({ data: [{ __apiName: "case", __primaryKey: "linked", title: "Existing case" }, { __apiName: "case", __primaryKey: "new", title: "New case" }] });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html><body><div id="root" data-public-token="token"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/?board=one`);
		await page.getByRole("button", { name: /Source case/ }).click();
		expect(await page.getByRole("button", { name: "Intake options" }).count()).toBe(0);
		expect(await page.getByRole("button", { name: "Star card" }).count()).toBe(0);
		expect(await page.getByRole("button", { name: "Move card" }).count()).toBe(0);
		await page.getByRole("tab", { name: "Links" }).click();
		await page.getByText("Related", { exact: true }).waitFor();
		expect(await page.getByRole("button", { name: /Add .* as a card/ }).count()).toBe(0);
		await page.getByRole("button", { name: /Show card for Existing case/ }).click();
		expect(await page.locator(".gx-wb-panel-bar").innerText()).toContain("Existing case");
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await page.waitForTimeout(200);
		expect(writes).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120_000);
