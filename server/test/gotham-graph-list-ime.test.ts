import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a legacy IME Enter does not submit the New list dialog", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const created: unknown[] = [];
		await page.route("http://localhost:8907/**", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path === "/gotham/api/v1/lists" && request.method() === "GET") return route.fulfill({ json: { data: [] } });
			if (path === "/gotham/api/v1/lists" && request.method() === "POST") {
				created.push(request.postDataJSON());
				return route.fulfill({ json: { id: "l1", ...request.postDataJSON() } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:1"]').waitFor();
		await page.locator('[data-node="City:1"] .gg-tile').click();
		await page.locator(".gg-row").first().click({ button: "right" });
		await page.getByText("Build list from current selection", { exact: true }).click();
		const input = page.getByLabel("List name");
		await input.waitFor();
		await input.fill("Tokyo");
		await input.evaluate((element) => {
			element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, isComposing: false, bubbles: true, cancelable: true }));
		});
		await page.waitForTimeout(400);
		expect(created).toHaveLength(0);
		await page.getByRole("heading", { name: "New list" }).waitFor();
		await input.press("Enter");
		await page.getByRole("heading", { name: "New list" }).waitFor({ state: "detached" });
		expect(created).toHaveLength(1);
		expect((created[0] as { title: string }).title).toBe("Tokyo");
	} finally {
		await browser.close();
	}
}, 240_000);
