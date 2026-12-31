import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a late save cannot reopen its graph after New graph or overwrite a second graph", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let release: (() => void) | undefined;
		let posts = 0;
		await page.route("http://localhost:8907/**", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/v1/graphs" && request.method() === "POST") {
				const id = `graph-${++posts}`;
				if (posts === 1) await new Promise<void>((resolve) => { release = resolve; });
				return route.fulfill({ json: { id, title: "Untitled graph", ...request.postDataJSON() } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const save = async () => page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await page.getByRole("button", { name: "Graphs" }).click();
		await save();
		while (!release) await new Promise((resolve) => setTimeout(resolve, 10));
		expect(posts).toBe(1);
		await page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.getByRole("button", { name: "History" }).click();
		await save();
		await page.getByText("Saved graph", { exact: true }).waitFor();
		expect(posts).toBe(2);
		release?.();
		await page.waitForTimeout(120);
		expect(await page.getByText("Saved graph", { exact: true }).count()).toBe(1);
		const result = await page.evaluate(() => new URLSearchParams(location.search).get("graph"));
		expect(result).toBe("graph-2");
	} finally {
		await browser.close();
	}
});
