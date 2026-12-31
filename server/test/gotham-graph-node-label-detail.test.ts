import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { loadGraphDetailFonts } from "./graph-detail-fonts";

const root = new URL("../../", import.meta.url);

test("canvas label backing contains rendered wide and narrow glyphs after label edits", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const blueprint = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const css = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const title = "WWWWWWWWWWWWWWWWWWWW";
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		await page.route("http://localhost:8905/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/Site/1")) return route.fulfill({ json: { __apiName: "Site", __primaryKey: "1", __title: title } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8905/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "Site", pk: "1" }])));
		await page.addStyleTag({ content: `${blueprint}\n${css}` });
		await page.addScriptTag({ content: js });
		const node = page.locator('[data-node="Site:1"]');
		await node.waitFor();
		const measure = () => node.evaluate((el) => {
			const text = el.querySelector<SVGGraphicsElement>(".gg-label")?.getBBox();
			const background = el.querySelector<SVGGraphicsElement>(".gg-label-bg")?.getBBox();
			if (!text || !background) throw new Error("Missing label geometry");
			return { text: text.width, background: background.width, leftPadding: text.x - background.x, rightPadding: background.x + background.width - text.x - text.width };
		});
		const wide = await measure();
		expect(wide.leftPadding).toBeGreaterThanOrEqual(3.9);
		expect(wide.rightPadding).toBeGreaterThanOrEqual(3.9);
		await loadGraphDetailFonts(page);
		const loaded = await measure();
		expect(loaded.background).toBeCloseTo(loaded.text + 8, 1);
		await node.locator(".gg-tile").click({ button: "right" });
		await page.getByText("Edit label…", { exact: true }).click();
		await page.getByRole("textbox", { name: "Object label" }).fill("iiiiiiiiiiiiiiiiiiii");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		const narrow = await measure();
		expect(narrow.leftPadding).toBeGreaterThanOrEqual(3.9);
		expect(narrow.rightPadding).toBeGreaterThanOrEqual(3.9);
		expect(narrow.background).toBeLessThan(wide.background);
	} finally {
		await browser.close();
	}
});
