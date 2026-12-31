import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["newer-copy", "board-switch", "switch-loading-error"])("a delayed properties read respects %s", async (scenario) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const gotham = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
	const requested = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const boardRequested = Promise.withResolvers<void>();
	const boardRelease = Promise.withResolvers<void>();
	const card = (id: string, title: string) => ({ id, title, type: "case", pk: id, stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] });
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(blueprint + gotham, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/boards/one") return Response.json({ id: "one", name: "Cases", cards: [card("first", "First case"), card("second", "Second case")] });
		if (path === "/gotham/api/v1/boards/two") { boardRequested.resolve(); if (scenario === "switch-loading-error") await boardRelease.promise; return Response.json({ id: "two", name: "Other board", cards: [card("third", "Third case")] }); }
		if (path.endsWith("/objects/case/first")) { requested.resolve(); await release.promise; return scenario === "switch-loading-error" ? new Response("unavailable", { status: 503 }) : Response.json({ __apiName: "case", __primaryKey: "first", description: "First description" }); }
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ permissions: ["clipboard-read", "clipboard-write"] });
		await page.goto(`http://localhost:${server.port}/?board=one`);
		await page.evaluate(() => navigator.clipboard.writeText("Meeting notes"));
		await page.getByRole("button", { name: /First case/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy properties" }).click();
		await requested.promise;
		if (scenario === "newer-copy") {
			await page.getByRole("button", { name: /Second case/ }).click({ button: "right" });
			await page.getByRole("menuitem", { name: "Copy title" }).click();
		} else {
			await page.evaluate(() => { history.pushState(null, "", "?board=two"); dispatchEvent(new PopStateEvent("popstate")); });
			if (scenario === "switch-loading-error") await boardRequested.promise;
			else await page.getByRole("button", { name: /Third case/ }).waitFor();
		}
		const expected = scenario === "newer-copy" ? "Second case" : "Meeting notes";
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
		const result = page.waitForResponse((response) => response.url().includes("/objects/case/first"));
		release.resolve();
		await result;
		await page.waitForTimeout(300);
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
		if (scenario === "switch-loading-error") {
			expect(await page.getByText("Could not load properties to copy", { exact: true }).count()).toBe(0);
			boardRelease.resolve();
			await page.getByRole("button", { name: /Third case/ }).waitFor();
		}
	} finally {
		release.resolve();
		boardRelease.resolve();
		await browser.close();
		server.stop(true);
	}
}, 120_000);
