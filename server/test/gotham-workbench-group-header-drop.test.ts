import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["priority", "assignee"])("dropping onto a collapsed %s group header moves the card", async (group) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const css = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
	const card = (id: string, title: string, stage: string, priority: number) => ({ id, title, type: "case", pk: id, stage, priority, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] });
	let stored = { name: "Cases", cards: [card("source", "Source case", "intake", 1), { ...card("peer", "Peer case", "triage", 2), assignee: "alex" }] };
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(blueprint + css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/boards/one") {
				if (request.method === "PUT") stored = await request.json() as typeof stored;
				return Response.json({ id: "one", ...stored });
			}
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=one`);
		if (group === "assignee") {
			await page.getByRole("button", { name: "Priority", exact: true }).first().click();
			await page.getByRole("menuitem", { name: "Assignee", exact: true }).click();
		}
		const triage = page.getByRole("group", { name: "Triage", exact: true });
		const header = triage.getByRole("button", { name: group === "priority" ? /Priority 2/ : /Assigned to alex/ });
		await header.click();
		expect(await header.getAttribute("aria-expanded")).toBe("false");
		await page.locator(".gx-wb-card", { hasText: "Source case" }).dragTo(header);
		for (let i = 0; i < 100 && (stored.cards[0].stage !== "triage" || (group === "priority" ? stored.cards[0].priority !== 2 : stored.cards[0].assignee !== "alex")); i++) await Bun.sleep(100);
		expect(stored.cards[0].stage).toBe("triage");
		expect(group === "priority" ? stored.cards[0].priority : stored.cards[0].assignee).toBe(group === "priority" ? 2 : "alex");
		await page.reload();
		if (group === "assignee") {
			await page.getByRole("button", { name: "Priority", exact: true }).first().click();
			await page.getByRole("menuitem", { name: "Assignee", exact: true }).click();
		}
		const target = page.getByRole("group", { name: group === "priority" ? "Triage: Priority 2" : "Triage: Assigned to alex" });
		await target.waitFor();
		expect(await target.locator(".gx-wb-card", { hasText: "Source case" }).count()).toBe(1);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120_000);
