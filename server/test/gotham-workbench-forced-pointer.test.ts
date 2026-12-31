import { expect, test } from "bun:test";
import { chromium, type Locator } from "playwright";

const marked = (target: Locator) =>
	target.evaluate((node) => {
		const style = getComputedStyle(node);
		return style.outlineStyle !== "none" && style.outlineWidth !== "0px";
	});

test("pointer-focused selected states keep their forced-colors cue with Blueprint focus styles off", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const root = `${import.meta.dir}/../..`;
	const css = [await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text(), await Bun.file(`${root}/web/gotham/gotham.css`).text(), await build.outputs.find((entry) => entry.path.endsWith(".css"))?.text()].join("\n");
	const card = (id: string, title: string) => ({ id, type: "case", pk: id, title, stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: "2025-10-20T12:00:00Z", log: [] });
	const server = Bun.serve({
		port: 0,
		fetch: (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css ?? "", { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/boards/case-board") return Response.json({ id: "case-board", name: "Case review", cards: [card("a", "Permit review"), card("b", "Records request")] });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark bp6-focus-disabled"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.emulateMedia({ forcedColors: "active" });
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
		const cards = page.locator(".gx-wb-columns .gx-wb-card");
		await cards.first().waitFor();
		await cards.nth(1).click();
		expect(await cards.nth(1).evaluate((node) => node === document.activeElement)).toBe(true);
		expect(await marked(cards.nth(1))).toBe(true);
		expect(await marked(cards.first())).toBe(false);
		const profile = page.getByRole("tab", { name: "Profile", exact: true });
		await profile.click();
		expect(await marked(profile)).toBe(true);
		const reverse = page.getByRole("button", { name: "Reverse sort", exact: true });
		await reverse.click();
		expect(await marked(reverse)).toBe(true);
		const listView = page.getByRole("button", { name: "List view", exact: true });
		await listView.click();
		expect(await marked(listView)).toBe(true);
		const row = page.locator(".gx-wb-table tbody tr").nth(1);
		await row.click();
		expect(await row.locator("td").first().evaluate((node) => getComputedStyle(node).borderLeftWidth)).toBe("2px");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
