import { expect, test } from "bun:test";
import { chromium } from "playwright";

for (const scenario of ["filter", "links", "retry", "cycle"] as const) {
	test(`Workbench ${scenario} handles paginated linked objects`, async () => {
		const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
		const script = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
		const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
		const css = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
		const card = (id: string, title: string) => ({ id, type: "case", pk: id, title, stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: "2025-10-20T12:00:00Z", log: [] });
		let failed = false;
		const pages: string[] = [];
		const server = Bun.serve({
			port: 0,
			fetch: (request) => {
				const url = new URL(request.url);
				if (url.pathname === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
				if (url.pathname === "/app.css") return new Response(blueprint + css, { headers: { "content-type": "text/css" } });
				if (url.pathname === "/gotham/api/v1/boards/case-board") return Response.json({ id: "case-board", name: "Case review", cards: [card("source", "Permit review"), card("linked", "Records request")] });
				if (url.pathname.endsWith("/outgoingLinkTypes")) return Response.json({ data: [{ apiName: "related", displayName: "Related cases" }] });
				if (url.pathname.endsWith("/objects/case/source/links/related")) {
					const token = url.searchParams.get("pageToken");
					pages.push(token ?? "first");
					if (scenario === "cycle") return Response.json({ data: [{ __apiName: "case", __primaryKey: "other", __title: "Other case" }], nextPageToken: "repeat" });
					if (scenario === "retry" && token && !failed) { failed = true; return new Response("unavailable", { status: 503 }); }
					return Response.json(token ? { data: [{ __apiName: "case", __primaryKey: "linked", __title: "Records request" }] } : { data: [{ __apiName: "case", __primaryKey: "other", __title: "Other case" }], nextPageToken: "second" });
				}
				if (url.pathname === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
				if (url.pathname.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
				if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/gotham/api/")) return Response.json({ data: [] });
				return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
			},
		});
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage({ viewport: { width: 1500, height: 850 } });
			await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
			const source = page.getByRole("button", { name: /Permit review/ });
			await source.waitFor();
			await source.click();
			if (scenario === "links") {
				await page.getByRole("tab", { name: "Links" }).click();
				await page.locator(".gx-wb-links").getByText("Records request", { exact: true }).waitFor();
			} else {
				await source.click({ button: "right" });
				await page.getByRole("menuitem", { name: "Filter to linked objects" }).click();
				if (scenario === "cycle") {
					await page.getByText("Could not load linked objects").waitFor();
					expect(pages).toEqual(["first", "repeat"]);
					return;
				}
				if (scenario === "retry") {
					await page.getByText("Could not load linked objects").waitFor();
					await page.getByRole("button", { name: "Retry" }).click();
				}
				await page.getByRole("button", { name: /Records request/ }).waitFor();
				expect(await page.locator(".gx-wb-columns .gx-wb-card").count()).toBe(1);
			}
			expect(pages).toEqual(scenario === "retry" ? ["first", "second", "first", "second"] : ["first", "second"]);
		} finally {
			await browser.close();
			server.stop(true);
		}
	});
}
