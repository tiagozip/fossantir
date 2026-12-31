import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a save requested during create persists the newer graph snapshot afterward", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let release: (() => void) | undefined;
		let releaseList: (() => void) | undefined;
		let listCalls = 0;
		let posts = 0;
		let updates = 0;
		let updateBody: { notes?: { text: string }[] } = {};
		await page.route("http://localhost:8907/**", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/v1/graphs" && request.method() === "GET") {
				if (++listCalls === 2) await new Promise<void>((resolve) => { releaseList = resolve; });
				return route.fulfill({ json: { data: [] } });
			}
			if (path === "/gotham/api/v1/graphs" && request.method() === "POST") {
				posts++;
				const body = request.postDataJSON();
				await new Promise<void>((resolve) => { release = resolve; });
				return route.fulfill({ json: { id: "graph-1", ...body } });
			}
			if (path === "/gotham/api/v1/graphs/graph-1" && request.method() === "PUT") {
				updates++;
				updateBody = request.postDataJSON();
				return route.fulfill({ json: { id: "graph-1", ...updateBody } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const save = () => page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		void save();
		while (!release) await new Promise((resolve) => setTimeout(resolve, 10));
		await page.getByRole("button", { name: "Add text" }).click();
		void save();
		release();
		await page.waitForResponse((response) => response.url().endsWith("/graphs/graph-1") && response.request().method() === "PUT");
		expect(posts).toBe(1);
		expect(updates).toBe(1);
		expect(updateBody.notes).toEqual([expect.objectContaining({ text: "Text" })]);
		while (!releaseList) await new Promise((resolve) => setTimeout(resolve, 10));
		await page.getByRole("button", { name: "Add text" }).click();
		await save();
		releaseList();
		await page.waitForResponse((response) => response.url().endsWith("/graphs/graph-1") && response.request().method() === "PUT");
		expect(posts).toBe(1);
		expect(updates).toBe(2);
		expect(updateBody.notes).toHaveLength(2);
	} finally {
		await browser.close();
	}
});
