import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("Gaia Board opens the exact loaded board in Workbench", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "gaia-board-open-"));
	try {
		symlinkSync(join(root, "node_modules"), join(scratch, "node_modules"));
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {BoardPanel} from ${JSON.stringify(join(root, "web/gotham/gaia-panels.tsx"))};createRoot(document.getElementById("root")).render(<BoardPanel onPick={()=>{}}/>);`);
		const build = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const script = build.outputs.find(output => output.path.endsWith(".js"));
		if (!script) throw new Error("Missing Board bundle");
		const js = await script.text();
		const css = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		let releaseBoard: (() => void) | undefined;
		const boardWait = new Promise<void>(resolve => { releaseBoard = resolve; });
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.route("http://localhost/**", async route => {
				const pathname = new URL(route.request().url()).pathname;
				if (pathname === "/preview") return route.fulfill({ contentType: "text/html", body: '<!doctype html><link rel="stylesheet" href="/preview.css"><div id="root"></div><script src="/preview.js"></script>' });
				if (pathname === "/preview.js") return route.fulfill({ contentType: "application/javascript", body: js });
				if (pathname === "/preview.css") return route.fulfill({ contentType: "text/css", body: css });
				if (pathname === "/gotham/api/v1/boards") { await boardWait; return route.fulfill({ json: { data: [{ id: "board/a?b#c", name: "First board", cards: [] }, { id: "other", name: "Other board", cards: [] }] } }); }
				return route.fulfill({ json: { data: [] } });
			});
			await page.goto("http://localhost/preview");
			expect(await page.getByRole("button", { name: "Open in Workbench" }).isDisabled()).toBe(true);
			await page.getByRole("button", { name: "Board actions" }).click();
			expect(await page.getByRole("menuitem", { name: "Open in Workbench" }).getAttribute("aria-disabled")).toBe("true");
			await page.keyboard.press("Escape");
			releaseBoard?.();
			await page.getByText("First board", { exact: true }).waitFor();
			await page.getByRole("button", { name: "Open in Workbench" }).click();
			expect(new URL(page.url()).pathname).toBe("/workspace/targetWorkbench");
			expect(new URL(page.url()).searchParams.get("board")).toBe("board/a?b#c");
			await page.evaluate(() => history.replaceState(null, "", "/preview"));
			await page.getByRole("button", { name: "Board actions" }).click();
			await page.getByRole("menuitem", { name: "Open in Workbench" }).click();
			expect(new URL(page.url()).searchParams.get("board")).toBe("board/a?b#c");
			await page.evaluate(() => history.replaceState(null, "", "/preview"));
			await page.getByRole("button", { name: "New board" }).click();
			expect(new URL(page.url()).searchParams.has("board")).toBe(false);
		} finally { await browser.close(); }
	} finally { rmSync(scratch, { recursive: true, force: true }); }
}, 240_000);
