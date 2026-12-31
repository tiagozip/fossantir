import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { browserHref, isGraphDeleteKey, isGraphSelectAllKey } from "../../web/gotham/graph-selection";

const root = new URL("../../", import.meta.url);

test("graph shortcut helpers map keys and browser links", () => {
	expect(browserHref({ __apiName: "City", __primaryKey: "a b" })).toBe("/workspace/browser?object=City%2Fa%20b");
	expect([isGraphDeleteKey("Delete"), isGraphDeleteKey("Backspace"), isGraphDeleteKey("d")]).toEqual([true, true, false]);
	expect([isGraphSelectAllKey("a", true, false), isGraphSelectAllKey("A", false, true), isGraphSelectAllKey("a", false, false)]).toEqual([true, true, false]);
});

test("double-click opens the object in browser, ctrl+a selects all and delete removes the selection", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext();
		const page = await context.newPage();
		let linkedRequests = 0;
		await context.route("http://localhost:8907/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path.startsWith("/workspace/")) return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/v1/graphs") return route.fulfill({ json: { data: [{ id: "g", title: "Cities", nodes: [{ type: "City", pk: "a", x: -80, y: 0 }, { type: "City", pk: "b", x: 80, y: 0 }] }] } });
			if (path.includes("/links/")) linkedRequests++;
			const match = path.match(/\/objects\/City\/(\w+)$/);
			if (match) return route.fulfill({ json: { __apiName: "City", __primaryKey: match[1], __title: `City ${match[1]}` } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		await page.getByText("Cities", { exact: true }).click();
		await page.locator('[data-node="City:b"]').waitFor();
		const popup = context.waitForEvent("page");
		await page.locator('[data-node="City:a"] .gg-tile').dblclick();
		const opened = await popup;
		expect(new URL(opened.url()).pathname + new URL(opened.url()).search).toBe("/workspace/browser?object=City%2Fa");
		await opened.close();
		await page.waitForTimeout(80);
		expect(linkedRequests).toBe(0);
		expect(await page.locator("[data-node]").count()).toBe(2);
		await page.locator('[data-node="City:a"]').focus();
		await page.keyboard.press("Control+a");
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(2);
		await page.locator('[data-node="City:b"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Actions" }).hover();
		expect(await page.getByRole("menuitem", { name: "Open in Browser" }).getAttribute("aria-disabled")).toBe("true");
		await page.keyboard.press("Escape");
		await page.locator('[data-node="City:b"]').focus();
		await page.keyboard.press("Escape");
		await page.locator('[data-node="City:b"] .gg-tile').click();
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(1);
		const second = context.waitForEvent("page");
		await page.locator('[data-node="City:b"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Actions" }).hover();
		await page.getByRole("menuitem", { name: "Open in Browser" }).click();
		expect(new URL((await second).url()).search).toBe("?object=City%2Fb");
		await page.locator('[data-node="City:a"]').focus();
		await page.keyboard.press("Control+a");
		await page.keyboard.press("Delete");
		expect(await page.locator("[data-node]").count()).toBe(0);

	} finally {
		await browser.close();
	}
});
