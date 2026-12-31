import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("simultaneous saves create one graph, a failed save can be retried, and a failed list refresh keeps the graph open", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Graph bundle missing");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let attempts = 0;
		let updates = 0;
		let listFailures = 0;
		await page.route("http://localhost:8907/**", (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/v1/graphs" && request.method() === "POST") {
				attempts++;
				if (attempts === 1) return route.fulfill({ status: 503, json: { error: "temporarily unavailable" } });
				return route.fulfill({ json: { id: "graph-1", title: "Untitled graph", ...request.postDataJSON() } });
			}
			if (path === "/gotham/api/v1/graphs/graph-1" && request.method() === "PUT") {
				updates++;
				return route.fulfill({ json: { id: "graph-1", title: "Untitled graph", ...request.postDataJSON() } });
			}
			if (path === "/gotham/api/v1/graphs" && listFailures++ > 0) return route.fulfill({ status: 503, json: {} });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.addScriptTag({ content: js });
		await page.getByRole("button", { name: "History" }).click();
		const save = () => page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await save();
		await page.getByText("Could not save the graph").waitFor();
		expect(attempts).toBe(1);
		await save();
		await page.getByText("Saved graph").waitFor();
		expect(attempts).toBe(2);
		await Promise.all([save(), save()]);
		await page.waitForFunction(() => document.querySelectorAll(".gg-log li").length >= 3);
		expect(attempts).toBe(2);
		expect(updates).toBe(1);
	} finally {
		await browser.close();
	}
});
