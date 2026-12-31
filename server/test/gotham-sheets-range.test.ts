import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("row gestures preserve the selection range and let highlighted text copy normally", async () => {
	const scratch = await mkdtemp(join(root, ".sheets-range-"));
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
				if (path.includes("/objects/assets")) return Response.json({ data: Array.from({ length: 7 }, (_, index) => ({ __apiName: "assets", __primaryKey: String(index + 1), name: `Asset ${index + 1}` })) });
				return Response.json({});
			},
		});
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/sheets?type=assets`);
		await page.locator(".gx-sh-table tbody tr").last().waitFor();
		const cell = (pk: string) => page.locator(`.gx-sh-table tbody tr[data-pk="${pk}"] td`).last();
		const selected = () => page.locator("tr[aria-selected=true]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-pk")));
		await cell("3").click();
		await cell("5").click({ modifiers: ["Shift"] });
		expect(await selected()).toEqual(["3", "4", "5"]);
		await cell("7").click({ modifiers: ["Shift"] });
		expect(await selected()).toEqual(["3", "4", "5", "6", "7"]);
		await page.locator(".gx-sh-count").click();
		await page.keyboard.press("Shift+ArrowUp");
		expect(await selected()).toEqual(["3", "4", "5", "6"]);
		expect(await page.locator(".gx-sh-focus").getAttribute("data-pk")).toBe("6");
		await cell("4").click({ button: "right" });
		const menu = page.locator(".gx-sh-context-menu");
		await menu.waitFor();
		expect(await menu.innerText()).toContain("4 selected rows");
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		await cell("7").click({ button: "right" });
		await menu.waitFor();
		expect(await menu.innerText()).toContain("Asset 7");
		expect(await selected()).toEqual(["7"]);
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
		const box = await cell("7").boundingBox();
		expect(box).not.toBeNull();
		if (!box) throw new Error("Missing cell bounds");
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + 120, box.y + box.height / 2, { steps: 4 });
		await page.mouse.up();
		expect(await page.evaluate(() => getSelection()?.toString().trim())).toBe("Asset 7");
		expect(await selected()).toEqual(["7"]);
		await page.keyboard.press("Control+c");
		expect((await page.evaluate(() => navigator.clipboard.readText())).trim()).toBe("Asset 7");
		await page.evaluate(() => window.getSelection()?.removeAllRanges());
		await page.keyboard.press("Control+c");
		await page.getByText("Copied 1 row", { exact: true }).waitFor();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Status\tTitle\tName\nNew\tAsset 7\tAsset 7");
		await cell("3").click();
		await cell("5").click({ modifiers: ["Shift"] });
		expect(await page.evaluate(() => getSelection()?.toString())).toBe("");
		await page.keyboard.press("Control+c");
		await page.getByText("Copied 3 rows", { exact: true }).waitFor();
		expect((await page.evaluate(() => navigator.clipboard.readText())).split("\n")).toHaveLength(4);
		const titleSort = page.locator('.gx-sh-sort').nth(1);
		await titleSort.focus();
		await titleSort.evaluate((button) => {
			button.dispatchEvent(new KeyboardEvent("keydown", { key: " ", isComposing: true, bubbles: true, cancelable: true }));
		});
		await page.keyboard.up("Space");
		expect(await page.locator('.gx-sh-table thead th[aria-sort]').count()).toBe(0);
		await page.keyboard.down("Space");
		await titleSort.evaluate((button) => button.dispatchEvent(new KeyboardEvent("keydown", { key: "Process", keyCode: 229, bubbles: true, cancelable: true })));
		await page.keyboard.up("Space");
		expect(await page.locator('.gx-sh-table thead th[aria-sort]').count()).toBe(0);
		expect(await titleSort.evaluate((button) => button.classList.contains("bp6-active"))).toBe(false);
		await page.keyboard.down("Space");
		await page.keyboard.press("Tab");
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.up("Space");
		expect(await page.locator('.gx-sh-table thead th[aria-sort]').count()).toBe(0);
		expect(await titleSort.evaluate((button) => button.classList.contains("bp6-active"))).toBe(false);
		await page.getByRole("button", { name: "Title column menu", exact: true }).focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.textContent?.includes("Sort ascending"));
		await page.evaluate(() => {
			document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
			document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: " ", keyCode: 229, bubbles: true, cancelable: true }));
		});
		expect(await page.locator('.gx-sh-table thead th[aria-sort]').count()).toBe(0);
		await page.keyboard.down("Enter");
		await page.getByRole("menuitem", { name: "Sort ascending" }).waitFor({ state: "hidden" });
		await page.keyboard.up("Enter");
		expect(await page.getByRole("menuitem", { name: "Sort ascending" }).count()).toBe(0);
		expect(await page.locator('.gx-sh-table thead th[aria-sort]').getAttribute("aria-sort")).toBe("ascending");
		await titleSort.click();
		await titleSort.click();
		expect(await page.locator('.gx-sh-table thead th[aria-sort]').count()).toBe(0);
		await page.getByRole("button", { name: "Title column menu", exact: true }).focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.textContent?.includes("Sort ascending"));
		await page.keyboard.press("End");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toContain("Configure columns");
		await page.keyboard.press("ArrowRight");
		await page.waitForFunction(() => document.activeElement?.classList.contains("gx-sh-config-column"), undefined, { timeout: 3000 });
		expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Name");
		await page.keyboard.press("ArrowLeft");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toContain("Configure columns");
		await page.locator(".gx-sh-count").click();
		await page.getByRole("menuitem", { name: "Sort ascending" }).waitFor({ state: "hidden" });
		await cell("3").click({ button: "right" });
		await page.waitForFunction(() => Boolean(document.activeElement?.closest('.gx-sh-context-menu [role="menuitem"]')), undefined, { timeout: 10000 });
		await page.evaluate(() => {
			document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
			document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true }));
		});
		expect(await menu.isVisible()).toBe(true);
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.gx-sh-context-menu [role="menuitem"]')))).toBe(true);
		await page.keyboard.press("End");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toContain("Export to CSV");
		await page.keyboard.press("ArrowRight");
		await page.waitForFunction(() => document.activeElement?.textContent === "3 selected rows", undefined, { timeout: 3000 });
		await page.keyboard.press("ArrowDown");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("All 7 rows");
		await page.keyboard.press("ArrowDown");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("3 selected rows");
		await page.keyboard.press("ArrowLeft");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toContain("Export to CSV");
		await page.keyboard.press("ArrowRight");
		await page.waitForFunction(() => document.activeElement?.textContent === "3 selected rows", undefined, { timeout: 3000 });
		const download = page.waitForEvent("download");
		await page.keyboard.press("Enter");
		const csv = await Bun.file(await (await download).path()).text();
		expect(csv.split("\r\n")).toHaveLength(4);
		await menu.waitFor({ state: "detached" });
		await page.locator('tr[data-pk="2"]').press("Space");
		expect(await selected()).toEqual(["2", "3", "4", "5"]);
		const row6 = page.locator('tr[data-pk="6"]');
		await row6.focus();
		const composition = await row6.evaluate((row) => [
			row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", isComposing: true, bubbles: true, cancelable: true })),
			row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true })),
		]);
		expect(composition).toEqual([true, true]);
		expect(await selected()).toEqual(["2", "3", "4", "5"]);
		expect(new URL(page.url()).searchParams.has("object")).toBe(false);
		await row6.press("Enter");
		expect(new URL(page.url()).searchParams.get("object")).toBe("assets/6");
	} finally {
		await browser?.close();
		server?.stop(true);
		await rm(scratch, { recursive: true, force: true });
	}
});
