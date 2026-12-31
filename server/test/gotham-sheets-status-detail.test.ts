import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("keeps row and bulk status menus inside a short viewport", async () => {
	const scratch = await mkdtemp(join(root, ".sheets-status-detail-"));
	try {
		const entry = join(scratch, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(join(root, "node_modules/react/index.js"))}; import {createRoot} from ${JSON.stringify(join(root, "node_modules/react-dom/client.js"))}; import {Sheets} from ${JSON.stringify(join(root, "web/gotham/sheets.tsx"))}; import ${JSON.stringify(join(root, "web/gotham/gotham.css"))}; createRoot(document.getElementById("root")).render(<Sheets/>);`);
		const built = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		expect(built.success).toBe(true);
		const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
		const css = `${await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await built.outputs.find((output) => output.path.endsWith(".css"))?.text()}`;
		const server = Bun.serve({
			port: 0,
			fetch(request) {
				const path = new URL(request.url).pathname;
				if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
				if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
				if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "subjects", displayName: "Subject", pluralDisplayName: "Subjects", primaryKey: "id", properties: {} }] });
				if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "subjects", __primaryKey: "1", __title: "Subject 1" }] });
				return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
			},
		});
		try {
			const browser = await chromium.launch();
			try {
				const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
				await page.goto(`http://localhost:${server.port}/workspace/sheets`);
				await page.locator(".gx-sh-title").waitFor();
				await page.setViewportSize({ width: 320, height: 160 });
				const verifyBounds = async () => {
					const menu = page.getByRole("menu");
					await menu.waitFor();
					const last = menu.getByRole("menuitem", { name: /Dismissed/ });
					await last.click({ trial: true, timeout: 6000 });
					await page.waitForFunction(() => {
						const popover = document.querySelector('[role="menu"]')?.closest(".bp6-popover-transition-container, .bp6-popover");
						return !popover || popover.getAnimations({ subtree: true }).every((animation) => animation.playState !== "running");
					});
					await page.locator(".bp6-popover-enter-active").waitFor({ state: "detached" });
					const bounds = await menu.boundingBox();
					if (!bounds) throw new Error("Missing status menu bounds");
					expect(bounds.y).toBeGreaterThanOrEqual(0);
					expect(bounds.y + bounds.height).toBeLessThanOrEqual(160);
				};
				await page.locator(".gx-sh-status").click({ timeout: 10000 });
				await verifyBounds();
				await page.keyboard.press("Escape");
				await page.getByRole("menu").waitFor({ state: "hidden" });
				await page.locator(".gx-sh-table tbody .gx-check label").click({ timeout: 10000 });
				await page.getByRole("button", { name: "Set status", exact: true }).click({ timeout: 10000 });
				await verifyBounds();
			} finally {
				await browser.close();
			}
		} finally {
			server.stop(true);
		}
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
}, 240_000);
