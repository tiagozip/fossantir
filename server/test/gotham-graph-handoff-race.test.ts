import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("pending cross-app object handoff cannot repopulate a new graph or erase a newer queue", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let release: (() => void) | undefined;
		let failNew = true;
		await page.route("http://localhost:8907/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/new")) return failNew ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { __apiName: "City", __primaryKey: "new", __title: "New" } });
			if (path.endsWith("/objects/City/old")) {
				await new Promise<void>((resolve) => { release = resolve; });
				return route.fulfill({ json: { __apiName: "City", __primaryKey: "old", __title: "Old" } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "old" }])));
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		while (!release) await new Promise((resolve) => setTimeout(resolve, 10));
		await page.getByRole("button", { name: "Graphs" }).click();
		await page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "new" }])));
		release?.();
		await page.waitForTimeout(120);
		expect(await page.locator("[data-node]").count()).toBe(0);
		expect(await page.evaluate(() => localStorage.getItem("gotham.workspace"))).toBe('[{"type":"City","pk":"new"}]');
		await page.reload();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.getByRole("button", { name: "History" }).click();
		await page.getByText("Some objects could not be added; reopen Graph to retry").waitFor();
		expect(await page.evaluate(() => localStorage.getItem("gotham.workspace"))).toBe('[{"type":"City","pk":"new"}]');
		failNew = false;
		await page.reload();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:new"]').waitFor();
		expect(await page.evaluate(() => localStorage.getItem("gotham.workspace"))).toBe(null);
	} finally {
		await browser.close();
	}
});
