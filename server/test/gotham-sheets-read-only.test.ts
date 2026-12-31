import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("read-only sheets keep selection and sorting but do not offer write gestures", async () => {
	const scratch = await mkdtemp(join(root, ".sheets-read-only-"));
	let browser: Browser | undefined;
	let server: ReturnType<typeof Bun.serve> | undefined;
	try {
		const entry = join(scratch, "entry.tsx");
		await Bun.write(entry, `import React from "react"; import { createRoot } from "react-dom/client"; import { Sheets } from "../web/gotham/sheets"; createRoot(document.getElementById("root")).render(<Sheets />);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		expect(build.success).toBe(true);
		const js = await build.outputs[0].text();
		server = Bun.serve({
			port: 0,
			fetch(request) {
				const path = new URL(request.url).pathname;
				if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
				if (path === "/workspace/sheets") return new Response('<!doctype html><div id="root" data-public-token="fixture"></div><script src="/app.js"></script>', { headers: { "content-type": "text/html" } });
				if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "assets", displayName: "Asset", properties: { name: { displayName: "Name", dataType: { type: "string" } } } }] });
				if (path.includes("/objects/assets")) return Response.json({ data: [{ __apiName: "assets", __primaryKey: "a", name: "Bravo" }, { __apiName: "assets", __primaryKey: "b", name: "Alpha" }] });
				return Response.json({});
			},
		});
		browser = await chromium.launch();
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/sheets?type=assets`);
		const rows = page.locator(".gx-sh-table tbody tr");
		await rows.first().waitFor();
		const name = page.getByRole("button", { name: "Name", exact: true });
		expect(await name.evaluate((node) => node.closest("th")?.draggable)).toBe(false);
		await name.click();
		expect(await rows.first().getAttribute("data-pk")).toBe("b");
		await rows.first().locator("td").last().click();
		await rows.first().focus();
		expect(await rows.first().getAttribute("aria-selected")).toBe("true");
		const canceled = await rows.first().evaluate((row) => !row.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true })));
		expect(canceled).toBe(false);
		expect(await rows.first().evaluate((row) => row.dispatchEvent(new MouseEvent("contextmenu", { button: 2, bubbles: true, cancelable: true })))).toBe(true);
		expect(await page.getByRole("menu").count()).toBe(0);
		expect(await rows.first().locator(".gx-sh-status").textContent()).toBe("New");
	} finally {
		await browser?.close();
		server?.stop(true);
		await rm(scratch, { recursive: true, force: true });
	}
});
