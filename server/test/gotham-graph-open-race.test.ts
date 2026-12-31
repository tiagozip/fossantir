import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a delayed object fetch cannot replace a newer graph or a new blank graph", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let release: (() => void) | undefined;
		let arrivals = 0;
		let linkedRequests = 0;
		await page.route("http://localhost:8907/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/v1/graphs") return route.fulfill({ json: { data: [{ id: "slow", title: "Slow graph", nodes: [{ type: "City", pk: "slow", x: 0, y: 0 }] }, { id: "fast", title: "Fast graph", nodes: [{ type: "City", pk: "fast", x: 0, y: 0 }] }] } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [{ apiName: "connected", displayName: "Connected", objectTypeApiName: "City", cardinality: "MANY" }] } });
			if (path.endsWith("/links/connected")) {
				linkedRequests++;
				return route.fulfill({ json: { data: [{ __apiName: "City", __primaryKey: "unrelated", __title: "Unrelated" }] } });
			}
			if (path.endsWith("/objects/City/slow")) {
				arrivals++;
				await new Promise<void>((resolve) => { release = resolve; });
				return route.fulfill({ json: { __apiName: "City", __primaryKey: "slow", __title: "Slow" } });
			}
			if (path.endsWith("/objects/City/fast")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "fast", __title: "Fast" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		await page.getByText("Slow graph", { exact: true }).click();
		while (arrivals < 1) await new Promise((resolve) => setTimeout(resolve, 10));
		await page.getByRole("status").filter({ hasText: "Loading graph…" }).waitFor();
		await page.getByText("Fast graph", { exact: true }).click();
		await page.locator('[data-node="City:fast"]').waitFor();
		expect(await page.getByText("Loading graph…").count()).toBe(0);
		release?.();
		release = undefined;
		await page.waitForTimeout(100);
		expect(await page.locator('[data-node="City:fast"]').count()).toBe(1);
		expect(await page.locator('[data-node="City:slow"]').count()).toBe(0);
		expect(await page.getByText("Loading graph…").count()).toBe(0);
		await page.getByText("Slow graph", { exact: true }).click();
		while (arrivals < 2) await new Promise((resolve) => setTimeout(resolve, 10));
		await page.getByRole("status").filter({ hasText: "Loading graph…" }).waitFor();
		await page.locator('[data-node="City:fast"] .gg-tile').dblclick();
		await page.waitForTimeout(80);
		expect(linkedRequests).toBe(0);
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		expect(await page.getByText("Loading graph…").count()).toBe(0);
		release?.();
		await page.waitForTimeout(100);
		expect(await page.locator("[data-node]").count()).toBe(0);
		expect(await page.getByText("Loading graph…").count()).toBe(0);
	} finally {
		await browser.close();
	}
});
