import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("home, end and page keys move and extend the row selection", async () => {
	const scratch = await mkdtemp(join(root, ".sheets-keys-"));
	let browser: Browser | undefined;
	let server: ReturnType<typeof Bun.serve> | undefined;
	try {
		const entry = join(scratch, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(join(root, "node_modules/react/index.js"))}; import { createRoot } from ${JSON.stringify(join(root, "node_modules/react-dom/client.js"))}; import { Sheets } from ${JSON.stringify(join(root, "web/gotham/sheets.tsx"))}; import ${JSON.stringify(join(root, "web/gotham/gotham.css"))}; createRoot(document.getElementById("root")).render(<Sheets />);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		expect(build.success).toBe(true);
		const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		const css = `${await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await build.outputs.find((output) => output.path.endsWith(".css"))?.text()}`;
		server = Bun.serve({
			port: 0,
			fetch(req) {
				const path = new URL(req.url).pathname;
				if (path === "/fixture.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
				if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
				if (path === "/workspace/sheets") return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
				if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "assets", displayName: "Asset", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } }] });
				if (path.includes("/objects/assets")) return Response.json({ data: Array.from({ length: 40 }, (_, index) => ({ __apiName: "assets", __primaryKey: String(index + 1), name: `Asset ${index + 1}` })) });
				return Response.json({});
			},
		});
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/sheets?type=assets`);
		await page.locator(".gx-sh-table tbody tr").last().waitFor();
		const cell = (pk: string) => page.locator(`.gx-sh-table tbody tr[data-pk="${pk}"] td`).last();
		const selected = () => page.locator("tr[aria-selected=true]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-pk")));
		const focused = () => page.locator(".gx-sh-focus").getAttribute("data-pk");
		await cell("3").click();
		await page.keyboard.press("End");
		expect(await selected()).toEqual(["40"]);
		expect(await focused()).toBe("40");
		expect(await page.evaluate(() => document.activeElement?.closest("tr")?.getAttribute("data-pk"))).toBe("40");
		await page.keyboard.press("Home");
		expect(await selected()).toEqual(["1"]);
		await page.keyboard.press("PageDown");
		const step = Number(await focused()) - 1;
		expect(step).toBeGreaterThan(1);
		expect(await selected()).toEqual([String(step + 1)]);
		await page.keyboard.press("PageUp");
		expect(await focused()).toBe("1");
		await page.keyboard.press("Shift+PageDown");
		expect(await selected()).toEqual(Array.from({ length: step + 1 }, (_, i) => String(i + 1)));
		await page.keyboard.press("Shift+Home");
		expect(await selected()).toEqual(["1"]);
		await cell("38").click();
		await page.keyboard.press("Shift+End");
		expect(await selected()).toEqual(["38", "39", "40"]);
		await page.keyboard.press("Enter");
		expect(new URL(page.url()).searchParams.get("object")).toBe("assets/40");
	} finally {
		await browser?.close();
		server?.stop(true);
		await rm(scratch, { recursive: true, force: true });
	}
}, 240000);
