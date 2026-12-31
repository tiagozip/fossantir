import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { graphFileName, graphHtml } from "../../web/gotham/graph-export";

const root = new URL("../../", import.meta.url);

test("graph html wraps the canvas in a standalone page with an escaped title", () => {
	const html = graphHtml('A <b> & "c"', "<svg><text>Boston</text></svg>");
	expect(html).toContain("<title>A &lt;b&gt; &amp; &quot;c&quot;</title>");
	expect(html).toContain("<body><svg><text>Boston</text></svg></body>");
	expect(graphFileName("Case 12/7: ports")).toBe("Case 12-7- ports.html");
	expect(graphFileName("  ")).toBe("Graph.html");
});

test("export as html downloads the rendered graph", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ acceptDownloads: true });
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		expect(await page.getByRole("menuitem", { name: "Export as HTML" }).getAttribute("aria-disabled")).toBe("true");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.reload();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:1"]').waitFor();
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		const pending = page.waitForEvent("download");
		await page.getByRole("menuitem", { name: "Export as HTML" }).click();
		const download = await pending;
		expect(download.suggestedFilename()).toBe("Untitled graph.html");
		const body = await Bun.file((await download.path()) ?? "").text();
		expect(body).toContain("<title>Untitled graph</title>");
		expect(body).toContain('data-node="City:1"');
		expect(body).toContain(">Boston</text>");
	} finally {
		await browser.close();
	}
});
