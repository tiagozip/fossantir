import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("Add text focuses the new annotation so it can be typed without a mouse", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:1"]').waitFor();
		const add = page.getByRole("button", { name: "Add text", exact: true });
		await add.focus();
		await page.keyboard.press("Enter");
		const note = page.locator(".gg-note").first();
		await note.waitFor();
		await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
		expect(await page.evaluate(() => !!document.activeElement?.closest(".gg-note"))).toBe(true);
		await page.keyboard.press("Control+a");
		await page.keyboard.type("Meeting point");
		await page.keyboard.press("Tab");
		expect(await note.innerText()).toContain("Meeting point");
		await page.waitForTimeout(400);
		expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
		await add.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gg-note").length === 2);
		await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
		await page.keyboard.press("Control+a");
		await page.keyboard.type("Second");
		await page.keyboard.press("Tab");
		expect(await page.locator(".gg-note").nth(1).innerText()).toContain("Second");
		expect(await note.innerText()).toContain("Meeting point");
	} finally {
		await browser.close();
	}
});
