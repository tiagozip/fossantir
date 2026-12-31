import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("selected, focused and open-menu graph states stay distinguishable in forced colors", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		for (const colorScheme of ["dark", "light"] as const) {
			const page = await browser.newPage({ viewport: { width: 1143, height: 691 }, forcedColors: "active", colorScheme });
			const types = [{ apiName: "org", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", properties: { name: { dataType: { type: "string" } } } }];
			await page.route("http://localhost:8907/**", (route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
				if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: types } });
				const single = path.match(/objects\/org\/(\w+)$/);
				if (single) return route.fulfill({ json: { __apiName: "org", __primaryKey: single[1], __title: `Org ${single[1]}` } });
				return route.fulfill({ json: { data: [] } });
			});
			await page.goto("http://localhost:8907/workspace/graph");
			await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "org", pk: "1" }, { type: "org", pk: "2" }, { type: "org", pk: "3" }])));
			await page.addStyleTag({ content: `${core}\n${own}` });
			await page.addScriptTag({ content: js });
			const nodes = ["1", "2", "3"].map((pk) => page.locator(`[data-node="org:${pk}"]`));
			for (const node of nodes) await node.waitFor();
			await nodes[0].locator(".gg-tile").click();
			await page.keyboard.press("Shift");
			await nodes[2].focus();
			await page.mouse.move(2, 680);
			const paint = (pk: string) =>
				page.locator(`[data-node="org:${pk}"] .gg-tile`).evaluate((tile) => {
					const style = getComputedStyle(tile);
					return `${style.stroke}|${style.strokeWidth}|${style.strokeDasharray}|${style.fill}|${style.outlineStyle}`;
				});
			const [selected, idle, focused] = await Promise.all([paint("1"), paint("2"), paint("3")]);
			console.log(colorScheme, { selected, idle, focused });
			expect(selected).not.toBe(idle);
			expect(focused).not.toBe(idle);
			expect(focused).not.toBe(selected);
			const shot = async (pk: string) => {
				const box = await page.locator(`[data-node="org:${pk}"] .gg-tile`).boundingBox();
				if (!box) throw new Error("no tile");
				return page.screenshot({ clip: { x: box.x - 3, y: box.y - 3, width: box.width + 6, height: box.height + 6 } });
			};
			const [a, b] = await Promise.all([shot("1"), shot("2")]);
			expect(Buffer.compare(a, b)).not.toBe(0);
			await nodes[0].locator(".gg-tile").click({ button: "right" });
			const menu = page.locator(".gg-context-menu .gg-menu").first();
			await menu.waitFor();
			const layout = menu.getByText("Layout", { exact: true }).locator("xpath=ancestor::a[1]");
			const actions = menu.getByText("Layers", { exact: true }).locator("xpath=ancestor::a[1]");
			await layout.hover();
			await page.locator(".bp6-popover-content").getByText("Force", { exact: true }).waitFor();
			await page.locator(".bp6-popover-content").getByText("Force", { exact: true }).hover();
			const rowPaint = (row: typeof layout) => row.evaluate((el) => { const style = getComputedStyle(el); return `${style.backgroundColor}|${style.outlineStyle}|${style.outlineColor}|${style.color}`; });
			const [open, closed] = await Promise.all([rowPaint(layout), rowPaint(actions)]);
			console.log(colorScheme, { open, closed });
			expect(open).not.toBe(closed);
			const canvas = await page.evaluate(() => { const probe = document.createElement("div"); probe.style.background = "Canvas"; probe.style.color = "HighlightText"; document.body.append(probe); const style = getComputedStyle(probe); const result = { canvas: style.backgroundColor, text: style.color }; probe.remove(); return result; });
			expect(open.split("|")[0]).not.toBe(canvas.canvas);
			expect(open.split("|")[3]).toBe(canvas.text);
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "hidden" });
			const layoutTrigger = page.locator(".gg-toolbar").getByRole("button", { name: "Layout" });
			const triggerPaint = () => layoutTrigger.evaluate((el) => { const style = getComputedStyle(el); return `${style.backgroundColor}|${style.color}|${style.outlineStyle}|${style.borderColor}`; });
			const closedTrigger = await triggerPaint();
			await layoutTrigger.click();
			await page.locator(".gg-drop-popover").waitFor();
			await page.mouse.move(2, 680);
			const openTrigger = await triggerPaint();
			console.log(colorScheme, { closedTrigger, openTrigger });
			expect(openTrigger).not.toBe(closedTrigger);
			await page.keyboard.press("Escape");
			const pixels = async (name: string) => {
				const button = page.getByRole("button", { name, exact: true });
				await button.evaluate((el) => (el as HTMLElement).blur());
				await page.mouse.move(2, 680);
				return button.screenshot({ animations: "disabled" });
			};
			for (const name of ["History", "Table"]) {
				const idle = await pixels(name);
				await page.getByRole("button", { name, exact: true }).click();
				const active = await pixels(name);
				expect(await page.getByRole("button", { name, exact: true }).getAttribute("aria-expanded")).toBe("true");
				expect(Buffer.compare(idle, active)).not.toBe(0);
			}
			await page.getByRole("button", { name: "Histogram", exact: true }).click();
			const bucket = page.locator(".gg-rows .gg-row").first();
			await bucket.waitFor();
			await page.locator("svg").first().click({ position: { x: 5, y: 5 } });
			await page.keyboard.press("Escape");
			const rowPixels = async () => {
				await bucket.evaluate((el) => (el as HTMLElement).blur());
				await page.mouse.move(2, 680);
				return bucket.locator(".gg-row-label").screenshot({ animations: "disabled" });
			};
			const idleRow = await rowPixels();
			await bucket.click();
			expect(await bucket.getAttribute("aria-pressed")).toBe("true");
			const onRow = await rowPixels();
			expect(Buffer.compare(idleRow, onRow)).not.toBe(0);
			await page.getByRole("button", { name: "Close helper" }).click();
			await page.keyboard.press("Escape");
			await nodes[0].focus();
			await page.keyboard.press("Enter");
			await page.keyboard.press("ContextMenu");
			await page.getByRole("menuitem", { name: "Edit label…" }).click();
			const labelDialog = page.getByRole("dialog", { name: "Edit label" });
			await labelDialog.waitFor();
			expect(await labelDialog.evaluate((el) => { const style = getComputedStyle(el); return `${style.borderTopStyle} ${style.borderTopWidth}`; })).toBe("solid 1px");
			await page.keyboard.press("Escape");
			await labelDialog.waitFor({ state: "hidden" });
			await page.close();
		}
	} finally {
		await browser.close();
	}
}, 300000);
