import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("mounted empty Sheets keeps its message and action visible across horizontal scrolling", async () => {
	const scratch = await mkdtemp(join(root, ".sheets-empty-frame-"));
	let browser: Browser | undefined;
	let server: ReturnType<typeof Bun.serve> | undefined;
	try {
		const entry = join(scratch, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(join(root, "node_modules/react/index.js"))}; import { createRoot } from ${JSON.stringify(join(root, "node_modules/react-dom/client.js"))}; import { Sheets } from ${JSON.stringify(join(root, "web/gotham/sheets.tsx"))}; import ${JSON.stringify(join(root, "web/gotham/gotham.css"))}; createRoot(document.getElementById("root")).render(<Sheets />);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		expect(build.success).toBe(true);
		const js = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
		const css = `${await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await build.outputs.find((output) => output.path.endsWith(".css"))!.text()}`;
		const properties = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`property${i}`, { displayName: `Asset inspection and classification property ${i}`, dataType: { type: "string" } }]));
		const objects = ["Alpha", "Bravo", "Charlie"].map((name, i) => ({ __apiName: "assets", __primaryKey: String(i), name }));
		server = Bun.serve({
			port: 0,
			fetch(req) {
				const path = new URL(req.url).pathname;
				if (path === "/fixture.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
				if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
				if (path === "/workspace/sheets") return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
				if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "assets", displayName: "Asset", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } }, ...properties } }] });
				if (path.includes("/objects/assets")) return Response.json({ data: objects });
				return Response.json({});
			},
		});
		browser = await chromium.launch();
		const page = await browser.newPage();
		for (const width of [1280, 480, 320]) {
			await page.setViewportSize({ width, height: 720 });
			await page.goto(`http://127.0.0.1:${server.port}/workspace/sheets`);
			const rows = page.locator(".gx-sh-table tbody tr:not(.gx-sh-nomatch)");
			await rows.last().waitFor();
			await page.getByRole("textbox", { name: "Filter title", exact: true }).fill("no-title-matches");
			await page.getByRole("heading", { name: "No rows match" }).waitFor();
			for (const fraction of [0, 0.5, 1]) {
				const bounds = await page.locator(".gx-sh-wrap").evaluate(async (el, fraction) => {
					const max = el.scrollWidth - el.clientWidth;
					el.scrollLeft = max * fraction;
					await new Promise(requestAnimationFrame);
					const pane = el.getBoundingClientRect();
					const action = el.querySelector<HTMLButtonElement>(".gx-sh-nomatch button");
					const heading = el.querySelector(".gx-sh-nomatch .bp6-heading");
					if (!action || !heading) throw new Error("Missing empty-state controls");
					const button = action.getBoundingClientRect();
					const title = heading.getBoundingClientRect();
					const x = (button.left + button.right) / 2;
					const y = (button.top + button.bottom) / 2;
					return { max, scroll: el.scrollLeft, inside: [button, title].every((box) => box.left >= pane.left && box.right <= pane.right && box.top >= pane.top && box.bottom <= pane.bottom), hit: action.contains(document.elementFromPoint(x, y)), x, y, documentWidth: document.documentElement.scrollWidth };
				}, fraction);
				expect(bounds.max).toBeGreaterThan(100);
				expect(Math.abs(bounds.scroll - bounds.max * fraction)).toBeLessThanOrEqual(1);
				expect(bounds.inside).toBe(true);
				expect(bounds.hit).toBe(true);
				expect(bounds.documentWidth).toBeLessThanOrEqual(width);
				if (fraction === 1) await page.mouse.click(bounds.x, bounds.y);
			}
			await rows.last().waitFor();
			expect(await rows.count()).toBe(3);
			expect(await page.getByRole("textbox", { name: "Filter title", exact: true }).inputValue()).toBe("");
		}
	} finally {
		try {
			await browser?.close();
		} finally {
			server?.stop(true);
			await rm(scratch, { recursive: true, force: true });
		}
	}
});
