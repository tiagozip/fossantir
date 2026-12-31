import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a toolbar menu closed by back or forward opens again and its items work", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path.startsWith("/workspace/")) return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "Person", displayName: "Person", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } }] } });
			const match = path.match(/\/objects\/Person\/(\d)$/);
			if (match) return route.fulfill({ json: { __apiName: "Person", __primaryKey: match[1], name: `P${match[1]}` } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "Person", pk: "1" }, { type: "Person", pk: "2" }, { type: "Person", pk: "3" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Person:3"]').waitFor();
		const layout = page.getByRole("button", { name: "Layout" }).first();
		await page.evaluate(() => history.pushState({}, "", "/workspace/graph?step=1"));
		for (const move of ["back", "forward", "back"] as const) {
			await layout.click();
			await page.getByRole("menuitem", { name: "Force" }).first().waitFor();
			await page.evaluate((direction) => (direction === "back" ? history.back() : history.forward()), move);
			await page.waitForFunction(() => !document.querySelector(".bp6-popover-content [role=menuitem]"));
			expect(await layout.getAttribute("aria-expanded")).toBe("false");
		}
		await layout.click();
		const row = page.getByRole("menuitem", { name: "Horizontal row" });
		await row.waitFor();
		expect(await page.locator(".gg-drop-portal").evaluate((portal) => (portal as HTMLElement).inert)).toBe(false);
		await row.click();
		await page.waitForFunction(() => !document.querySelector(".bp6-popover-content [role=menuitem]"));
		const ys = await page.locator("[data-node]").evaluateAll((all) => all.map((node) => Math.round(node.querySelector(".gg-tile")?.getBoundingClientRect().y ?? 0)));
		expect(new Set(ys).size).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);
