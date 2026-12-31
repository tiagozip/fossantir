import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["ready", "error", "moved", "pointer", "menu"])("linked filter initial %s preserves appropriate focus", async (scenario) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const requested = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const card = (id: string, title: string) => ({ id, title, type: "case", pk: id, stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] });
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/boards/one") return Response.json({ id: "one", name: "Cases", cards: [card("source", "Source case"), card("linked", "Linked case")] });
		if (path.endsWith("/outgoingLinkTypes")) { requested.resolve(); await release.promise; return scenario === "error" ? new Response("unavailable", { status: 503 }) : Response.json({ data: [{ apiName: "related", displayName: "Related" }] }); }
		if (path.endsWith("/objects/case/source/links/related")) return Response.json({ data: [{ __apiName: "case", __primaryKey: "linked" }] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/?board=one`);
		const source = page.getByRole("button", { name: /Source case/ });
		await source.focus();
		if (scenario === "pointer") await source.click({ button: "right" });
		else await page.keyboard.press("Shift+F10");
		const filter = page.getByRole("menuitem", { name: "Filter to linked objects" });
		if (scenario === "pointer") await filter.dispatchEvent("click", { detail: 1 });
		else await filter.press("Enter");
		await requested.promise;
		const search = page.getByRole("textbox", { name: "Search cards" });
		if (scenario === "moved") await search.focus();
		if (scenario === "menu") {
			await page.getByRole("button", { name: "Priority", exact: true }).last().click();
			await page.getByRole("menuitem", { name: "Priority 1", exact: true }).focus();
		}
		release.resolve();
		const target = scenario === "error" ? page.getByRole("button", { name: "Retry", exact: true }) : scenario === "moved" ? search : scenario === "menu" ? page.getByRole("menuitem", { name: "Priority 1", exact: true }) : page.getByRole("button", { name: "Clear linked filter" });
		if (scenario === "ready") await page.getByRole("button", { name: /Linked case/ }).waitFor();
		else if (scenario === "error") await target.waitFor();
		else await page.getByRole("button", { name: /Linked case/ }).waitFor();
		if (scenario === "pointer") expect(await target.evaluate((node) => document.activeElement === node)).toBe(false);
		else expect(await target.evaluate((node) => document.activeElement === node)).toBe(true);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
}, 120_000);
