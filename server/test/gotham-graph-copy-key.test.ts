import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("ctrl+c copies the canvas selection and reports a denied clipboard", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			const match = path.match(/\/objects\/City\/(\w+)$/);
			if (match) return route.fulfill({ json: { __apiName: "City", __primaryKey: match[1], __title: match[1] === "a" ? "Boston" : "Newark" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => {
			localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "a" }, { type: "City", pk: "b" }]));
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("denied"); } } });
		});
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:b"]').waitFor();
		const canvas = await page.locator(".gg-canvas").boundingBox();
		if (!canvas) throw new Error("No canvas");
		await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height - 12);
		await page.keyboard.press("Control+c");
		await page.waitForTimeout(80);
		await page.getByRole("button", { name: "History", exact: true }).click();
		expect(await page.locator(".gg-log li").count()).toBe(1);
		await page.keyboard.press("Control+a");
		await page.keyboard.press("Control+c");
		await page.getByText("Could not copy 2 objects", { exact: true }).waitFor();
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { localStorage.setItem("copied", text); } } }));
		await page.keyboard.press("Control+c");
		await page.getByText("Copied 2 objects", { exact: true }).waitFor();
		expect((await page.evaluate(() => localStorage.getItem("copied")))?.split("\n").sort()).toEqual(["City\tBoston", "City\tNewark"]);
	} finally {
		await browser.close();
	}
});
