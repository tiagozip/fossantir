import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("Globe Board retains the full name of a truncated board", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "gaia-board-label-"));
	try {
		symlinkSync(join(root, "node_modules"), join(scratch, "node_modules"));
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {BoardPanel} from ${JSON.stringify(join(root, "web/gotham/gaia-panels.tsx"))};createRoot(document.getElementById("root")).render(<BoardPanel onPick={()=>{}}/>);`);
		const build = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const script = build.outputs.find((output) => output.path.endsWith(".js"));
		if (!script) throw new Error("Missing Board bundle");
		const fontStyle = (await Bun.file(join(root, "server/services/gotham.ts")).text()).match(/<style>(@font-face[^<]+)<\/style>/)?.[1];
		if (!fontStyle) throw new Error("Gotham shell font definitions were not found");
		const css = `${fontStyle}\n${(await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css"].map((path) => Bun.file(join(root, path)).text()))).join("\n")}`;
		const name = "A long saved board name ".repeat(20).trim();
		const assigneeName = "River Morgan ".repeat(30).trim();
		const js = await script.text();
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
			await page.route("http://localhost/**", (route) => {
				const { pathname } = new URL(route.request().url());
				if (pathname === "/preview") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/preview.css"></head><body class="bp6-dark"><div id="root"></div><script src="/preview.js"></script></body></html>' });
				if (pathname === "/preview.js") return route.fulfill({ contentType: "application/javascript", body: js });
				if (pathname === "/preview.css") return route.fulfill({ contentType: "text/css", body: css });
				if (/^\/assets\/content-addressable-storage\/frontend\/[a-f0-9]{64}\.woff2$/.test(pathname)) return route.fulfill({ path: join(root, "bundles/frontend", pathname.split("/").at(-1) ?? ""), contentType: "font/woff2" });
				if (pathname === "/gotham/api/v1/boards") return route.fulfill({ json: { data: [{ name, cards: [{ id: "1", type: "unavailable", pk: "1", title: "Pending card", stage: "triage", priority: 1, checks: [false], assignee: "u-long", created: "2026-01-01", log: [] }] }] } });
				if (pathname === "/gotham/api/users/resolve") return route.fulfill({ json: { data: { "u-long": { id: "u-long", username: "river", displayName: assigneeName } } } });
				return route.fulfill({ json: { data: [] } });
			});
			await page.goto("http://localhost/preview");
			const label = page.getByText(name, { exact: true });
			await label.waitFor();
			expect(await page.evaluate(async () => (await document.fonts.load("400 13px source-sans-pro")).some((face) => face.status === "loaded"))).toBe(true);
			expect(await label.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
			expect(await label.getAttribute("title")).toBe(name);
			const subtitle = page.locator(".gx-bp-card-sub");
			expect((await subtitle.innerText()).trim()).toBe("1 open step");
			expect(await subtitle.getAttribute("title")).toBe("1 open step");
			const assignee = page.locator(".gx-bp-assignee");
			await page.waitForFunction((text) => document.querySelector(".gx-bp-assignee")?.textContent === text, assigneeName);
			expect(await assignee.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
			expect(await assignee.getAttribute("title")).toBe(assigneeName);
		} finally {
			await browser.close();
		}
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
});