import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("saved Graphs aside distinguishes an unavailable list from an empty list and retries", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Graph bundle missing");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let calls = 0;
		let failing = true;
		let empty = false;
		let releaseInitial: (() => void) | undefined;
		const initial = new Promise<void>((resolve) => { releaseInitial = resolve; });
		await page.route("http://localhost:8907/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/v1/graphs") {
				calls++;
				await initial;
				if (failing) return route.fulfill({ status: 503, json: {} });
				return route.fulfill({ json: { data: empty ? [] : [{ id: "ready", title: "Reopened investigation", nodes: [] }] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		const aside = page.locator("aside.gg-panel");
		await aside.getByRole("status").filter({ hasText: "Loading saved graphs…" }).waitFor();
		expect(await aside.getByText("No saved graphs yet").count()).toBe(0);
		releaseInitial?.();
		await aside.getByText("Could not load saved graphs. Retry").waitFor();
		expect(await aside.getByText("Loading saved graphs…").count()).toBe(0);
		expect(await aside.getByText("No saved graphs yet").count()).toBe(0);
		expect(await aside.getByText("Reopened investigation").count()).toBe(0);
		failing = false;
		await aside.getByText("Could not load saved graphs. Retry").locator("xpath=ancestor::a[1]").focus();
		const beforeRetry = calls;
		await page.keyboard.press("Enter");
		await aside.getByText("Reopened investigation").waitFor();
		expect(await aside.getByRole("button", { name: "Close helper" }).evaluate((el) => el === document.activeElement)).toBe(true);
		expect(calls - beforeRetry).toBe(1);
		expect(await aside.getByText("Could not load saved graphs. Retry").count()).toBe(0);
		await page.setViewportSize({ width: 320, height: 180 });
		const list = aside.locator(".gg-panel-scroll");
		expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
		empty = true;
		await page.reload();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		await aside.getByText("No saved graphs yet").waitFor();
		expect(await aside.getByText("Loading saved graphs…").count()).toBe(0);
	} finally {
		await browser.close();
	}
});
