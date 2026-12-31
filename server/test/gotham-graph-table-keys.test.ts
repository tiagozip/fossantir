import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("table objects can be selected by keyboard using graph selection conventions", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const objects = ["Boston", "Boulder"].map((name, index) => ({ __apiName: "City", __primaryKey: String(index), __title: name }));
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			const object = objects.find((value) => path.endsWith(`/objects/${value.__apiName}/${value.__primaryKey}`));
			if (object) return route.fulfill({ json: object });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate((refs) => localStorage.setItem("gotham.workspace", JSON.stringify(refs)), objects.map((object) => ({ type: object.__apiName, pk: object.__primaryKey })));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator("[data-node]").nth(1).waitFor();
		await page.getByRole("button", { name: "Table", exact: true }).click();
		const rows = page.locator(".gg-table tbody tr");
		await rows.first().focus();
		expect(await rows.first().evaluate((row) => row === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		expect(await page.locator('[data-node="City:0"]').getAttribute("aria-pressed")).toBe("true");
		await rows.nth(1).focus();
		await page.keyboard.press("Shift+Space");
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(2);
		await rows.nth(1).focus();
		await page.keyboard.press("Shift+Space");
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(1);
		await rows.nth(1).focus();
		await page.keyboard.press("Control+Space");
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(1);
		await rows.nth(1).click();
		expect(await page.locator('[data-node="City:1"]').getAttribute("aria-pressed")).toBe("true");
		expect(await page.locator('[data-node="City:0"]').getAttribute("aria-pressed")).toBe("false");
	} finally {
		await browser.close();
	}
});
