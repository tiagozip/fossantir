import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("deleting the focused node moves focus to a remaining node, then to the finder", async () => {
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
			const match = path.match(/\/objects\/City\/(\d)$/);
			if (match) return route.fulfill({ json: { __apiName: "City", __primaryKey: match[1], __title: ["Boston", "Boulder", "Boise"][Number(match[1]) - 1] } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }, { type: "City", pk: "2" }, { type: "City", pk: "3" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const focused = () => page.evaluate(() => {
			const active = document.activeElement;
			return active?.getAttribute("data-node") ?? active?.getAttribute("aria-label") ?? active?.tagName;
		});
		await page.locator('[data-node="City:3"]').waitFor();
		await page.locator('[data-node="City:1"] .gg-tile').click();
		await page.locator('[data-node="City:1"]').focus();
		await page.keyboard.press("Delete");
		await page.locator('[data-node="City:1"]').waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.hasAttribute("data-node"));
		const second = await focused();
		expect(["City:2", "City:3"]).toContain(second ?? "");
		await page.keyboard.press("Enter");
		await page.keyboard.press("Delete");
		await page.locator(`[data-node="${second}"]`).waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.hasAttribute("data-node"));
		const last = await focused();
		expect(last).not.toBe(second);
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
		await page.locator("[data-node]").first().waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement && document.activeElement !== document.body);
		expect(await focused()).toBe("Find objects to add");
	} finally {
		await browser.close();
	}
});
