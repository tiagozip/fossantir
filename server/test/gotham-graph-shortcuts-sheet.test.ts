import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("question mark opens the shortcut sheet, Escape closes it and returns focus", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const object = { __apiName: "City", __primaryKey: "1", __title: "Boston" };
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: object });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const node = page.locator('[data-node="City:1"]');
		await node.waitFor();
		await node.focus();
		await page.keyboard.press("Shift+?");
		const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		await dialog.waitFor();
		const close = dialog.locator(".bp6-dialog-footer").getByRole("button", { name: "Close", exact: true });
		await close.waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent === "Close" && !!document.activeElement.closest(".bp6-dialog-footer"));
		expect(await dialog.getByText("Ctrl or Cmd + Shift + S", { exact: true }).count()).toBe(1);
		expect(await dialog.getByText("Find links to objects on the graph", { exact: true }).count()).toBe(1);
		expect(await dialog.getByText("Select linked objects", { exact: true }).count()).toBe(1);
		expect(await dialog.getByText("Expand the selection to linked objects", { exact: true }).count()).toBe(1);
		await page.keyboard.press("Escape");
		await page.locator(".gg-shortcut-sheet").waitFor({ state: "hidden" });
		expect(await dialog.count()).toBe(0);
		expect(await node.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.getByPlaceholder("Find artifacts, objects and links…").focus();
		await page.keyboard.press("Shift+?");
		expect(await page.getByRole("dialog", { name: "Keyboard shortcuts" }).count()).toBe(0);
	} finally {
		await browser.close();
	}
});
