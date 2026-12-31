import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a saved graph request shows loading and a recoverable failure instead of the empty prompt", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let finish: (() => void) | undefined;
		await page.route("http://localhost:8907/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/graphs/missing")) {
				await new Promise<void>((resolve) => { finish = resolve; });
				return route.fulfill({ status: 404, json: {} });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph?graph=missing");
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.getByRole("status").filter({ hasText: "Loading graph…" }).waitFor();
		expect(await page.getByText("This graph is empty, add objects to get started.").count()).toBe(0);
		finish?.();
		await page.getByRole("alert").filter({ hasText: "Could not load graph. Reopen the graph to retry." }).waitFor();
		expect(await page.getByText("Loading graph…").count()).toBe(0);
		expect(await page.getByText("This graph is empty, add objects to get started.").count()).toBe(0);
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/graph");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText("This graph is empty, add objects to get started.").waitFor();
		expect(await page.getByRole("alert").count()).toBe(0);
	} finally {
		await browser.close();
	}
});
