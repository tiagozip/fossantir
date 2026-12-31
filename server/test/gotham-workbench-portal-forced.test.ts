import { expect, test } from "bun:test";
import { chromium } from "playwright";

const script = (async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const css = await build.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	return { js: await build.outputs[0]?.text(), css: css ?? "" };
})();

const card = (id: string, title: string) => ({ id, type: "case", pk: id, title, stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: "2025-10-20T12:00:00Z", log: [] });

const serve = async () => {
	const { js, css } = await script;
	const server = Bun.serve({
		port: 0,
		fetch: (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/boards/case-board") return Response.json({ id: "case-board", name: "Case review", cards: [card("a", "Permit review"), card("b", "Records request")] });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	return server;
};

const edgeOf = (page: import("playwright").Page) => page.locator(".bp6-popover").last().evaluate((node) => ({ portal: !!node.closest(".gx-wb-portal"), style: getComputedStyle(node).borderTopStyle, width: getComputedStyle(node).borderTopWidth }));

for (const colorScheme of ["dark", "light"] as const) {
	test(`Workbench sort and card menus keep a visible boundary in forced colors (${colorScheme})`, async () => {
		const server = await serve();
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
			await page.locator(".gx-wb-columns .gx-wb-card").first().waitFor();
			await page.getByRole("button", { name: "Time created", exact: true }).click();
			await page.getByRole("menuitem", { name: "Title", exact: true }).waitFor();
			expect(await edgeOf(page)).toEqual({ portal: true, style: "solid", width: "1px" });
			await page.keyboard.press("Escape");
			await page.getByRole("menuitem", { name: "Title", exact: true }).waitFor({ state: "detached" });
			await page.getByRole("button", { name: /Permit review/ }).first().click({ button: "right" });
			await page.locator(".bp6-popover .bp6-menu").last().waitFor();
			expect(await edgeOf(page)).toEqual({ portal: true, style: "solid", width: "1px" });
			await page.keyboard.press("Escape");
		} finally {
			await browser.close();
			server.stop(true);
		}
	});
}

test("Workbench popover menus keep no border outside forced colors", async () => {
	const server = await serve();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
		await page.locator(".gx-wb-columns .gx-wb-card").first().waitFor();
		await page.getByRole("button", { name: "Time created", exact: true }).click();
		await page.getByRole("menuitem", { name: "Title", exact: true }).waitFor();
		expect(await page.locator(".bp6-popover").last().evaluate((node) => getComputedStyle(node).borderTopStyle)).toBe("none");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
