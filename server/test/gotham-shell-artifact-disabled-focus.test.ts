import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("Artifact actions recovers from disabled-row clicks, FolderPicker clears canceled breadcrumbs and forced-colors marks selected folders", async () => {
	const built = await Bun.build({
		entrypoints: ["shell-filebar-fixture"],
		target: "browser",
		format: "iife",
		minify: true,
		define: { "process.env.NODE_ENV": '"production"' },
		plugins: [
			{
				name: "shell-filebar-fixture",
				setup(build) {
					build.onResolve({ filter: /^shell-filebar-fixture$/ }, () => ({ path: "fixture", namespace: "fixture" }));
					build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
						loader: "tsx",
						resolveDir: root,
						contents: `import { useState } from "react"; import { createRoot } from "react-dom/client"; import { Button } from "@blueprintjs/core"; import { FileBar } from "./web/gotham/files"; const App = () => { const [rid, setRid] = useState<string | undefined>(undefined); (window as unknown as { setRid: (next?: string) => void }).setRid = setRid; return <header className="gx-bar"><FileBar file={{ kind: "graphs", rid, onRename: () => {} }} title="Fixture graph" icon="graph"><Button variant="minimal" className="gx-bar-mini" icon="star-empty" aria-label="Add to favorites" /></FileBar><Button variant="minimal" className="gx-bar-menu">File</Button></header>; }; createRoot(document.getElementById("root")!).render(<App />);`,
					}));
				},
			},
		],
	});
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs[0].text();
	const [bp, own] = await Promise.all([
		Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text(),
		Bun.file(join(root, "web/gotham/gotham.css")).text(),
	]);
	const foundry = { rid: "ri.compass.main.folder.0", name: "Foundry", type: "folder" };
	const home = { rid: "ri.compass.main.folder.home", name: "Home", type: "folder" };
	const ops = { rid: "ri.compass.main.folder.ops", name: "Operations", type: "folder" };
	let gateHome = false;
	const homeStarted = Promise.withResolvers<void>();
	const releaseHome = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 120,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${bp}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/compass/api/resources/graph-a") return Response.json({ rid: "graph-a", name: "Fixture graph", type: "otgraph-otgraph", namedAncestors: [foundry, home, { rid: "graph-a", name: "Fixture graph" }] });
			if (path === `/compass/api/resources/${home.rid}`) return Response.json({ ...home, namedAncestors: [foundry, home] });
			if (path === `/compass/api/resources/${ops.rid}`) return Response.json({ ...ops, namedAncestors: [foundry, home, ops] });
			if (path === `/compass/api/folders/${home.rid}/children`) {
				if (gateHome) {
					homeStarted.resolve();
					await releaseHome.promise;
				}
				return Response.json({ values: [ops] });
			}
			if (path === `/compass/api/folders/${ops.rid}/children`) return Response.json({ values: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div class="gx-shell bp6-dark" id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		page.setDefaultTimeout(30_000);
		await page.goto(server.url.href);
		const caret = page.getByRole("button", { name: "Artifact actions", exact: true });
		await caret.waitFor();
		await caret.focus();
		await page.keyboard.press("Enter");
		const menu = page.locator(".gx-artifact-list-frame");
		await menu.waitFor();
		const disabledMove = menu.getByRole("menuitem", { name: "Move…", exact: true });
		expect(await disabledMove.getAttribute("aria-disabled")).toBe("true");
		await disabledMove.click({ force: true });
		await page.keyboard.press("Escape");
		expect(await caret.getAttribute("aria-expanded")).toBe("false");
		await menu.waitFor({ state: "detached" });
		expect(await caret.evaluate((el) => document.activeElement === el)).toBe(true);

		await page.keyboard.press("Enter");
		await menu.waitFor();
		await disabledMove.click({ force: true });
		await page.keyboard.press("ArrowUp");
		expect(await menu.getByRole("menuitem", { name: "Open in new window", exact: true }).evaluate((el) => document.activeElement === el)).toBe(true);
		await menu.locator(".bp6-menu-divider").click();
		await page.keyboard.press("ArrowDown");
		expect(await menu.getByRole("menuitem", { name: "Save", exact: true }).evaluate((el) => document.activeElement === el)).toBe(true);
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "detached" });
		expect(await caret.evaluate((el) => document.activeElement === el)).toBe(true);

		await page.keyboard.press("Enter");
		await menu.waitFor();
		await menu.locator(".bp6-menu-divider").click();
		await page.keyboard.press("Tab");
		await menu.waitFor({ state: "detached" });
		expect(await page.getByRole("button", { name: "File", exact: true }).evaluate((el) => document.activeElement === el)).toBe(true);

		await page.evaluate(() => (window as unknown as { setRid: (next?: string) => void }).setRid("graph-a"));
		await page.getByRole("navigation", { name: "Location in Compass" }).getByText("Home", { exact: true }).waitFor();
		await caret.click();
		await menu.getByRole("menuitem", { name: "Move…", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Move Fixture graph" });
		const opsRow = dialog.getByRole("menuitem", { name: "Operations", exact: true });
		await opsRow.waitFor();
		await opsRow.click();

		await page.emulateMedia({ forcedColors: "active" });
		await dialog.getByRole("button", { name: "Move here", exact: true }).focus();
		const fcSelected = await opsRow.evaluate((node) => {
			const style = getComputedStyle(node);
			return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineOffset: style.outlineOffset };
		});
		expect(fcSelected).toEqual({ outlineStyle: "solid", outlineWidth: "1px", outlineOffset: "-1px" });
		await page.emulateMedia({ forcedColors: "none" });

		await dialog.getByRole("button", { name: "Open folder", exact: true }).click();
		await dialog.getByText("No folders here").waitFor();
		expect(await dialog.locator(".gx-file-crumbs").getByText("Operations", { exact: true }).count()).toBe(1);
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await dialog.waitFor({ state: "detached" });

		gateHome = true;
		await caret.click();
		await menu.getByRole("menuitem", { name: "Move…", exact: true }).click();
		await homeStarted.promise;
		expect(await dialog.locator(".gx-file-crumbs").getByText("Operations", { exact: true }).count()).toBe(0);
		releaseHome.resolve();
		await dialog.getByRole("menuitem", { name: "Operations", exact: true }).waitFor();
	} finally {
		releaseHome.resolve();
		await browser?.close();
		server.stop(true);
	}
}, 300_000);
