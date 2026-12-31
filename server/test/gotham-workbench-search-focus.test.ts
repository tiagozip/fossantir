import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Workbench search fields retain visible forced-color focus", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const css = [await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text(), await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text(), await build.outputs.find((entry) => entry.path.endsWith(".css"))?.text()].join("\n");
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
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const search = page.getByRole("textbox", { name: "Search cards", exact: true });
			await search.focus();
			const checkFocus = async (selector: string) => page.locator(selector).evaluate((node) => {
				const style = getComputedStyle(node);
				return { outline: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset, edge: style.outlineColor, fill: style.backgroundColor };
			});
			const boardPaint = await checkFocus(".gx-wb-search input");
			expect(boardPaint.outline).toBe("solid");
			expect(boardPaint.width).toBe("2px");
			expect(boardPaint.edge).not.toBe(boardPaint.fill);
			await page.getByRole("button", { name: "Add card", exact: true }).first().click();
			const input = page.getByRole("combobox", { name: "Search objects to add", exact: true });
			await input.focus();
			const addPaint = await checkFocus("input[placeholder='Search objects to add']");
			expect(addPaint.outline).toBe("solid");
			expect(addPaint.width).toBe("2px");
			expect(addPaint.edge).not.toBe(addPaint.fill);
			await input.press("Escape");
			await input.waitFor({ state: "detached" });
		}

	} finally {
		await browser.close();
		server.stop(true);
	}
});
