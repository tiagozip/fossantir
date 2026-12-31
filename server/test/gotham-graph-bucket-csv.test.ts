import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("copies selected histogram bucket names as CSV rows", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston", region: "North\nEast" } });
			if (path.endsWith("/objects/Country/2")) return route.fulfill({ json: { __apiName: "Country", __primaryKey: "2", __title: "Canada", region: "West" } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: { region: { displayName: "Region", dataType: { type: "string" } } } }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => {
			localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }, { type: "Country", pk: "2" }]));
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { localStorage.setItem("copied", text); } } });
		});
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:1"]').waitFor();
		await page.locator(".gg-row").filter({ hasText: "City" }).click({ button: "right" });
		await page.getByText("Copy selected bucket names to CSV", { exact: true }).click();
		await page.waitForFunction(() => localStorage.getItem("copied") !== null);
		expect(await page.evaluate(() => localStorage.getItem("copied"))).toBe("City\n");
		await page.locator('[data-node="Country:2"]').waitFor();
		await page.locator(".gg-row").filter({ hasText: "North" }).click({ button: "right" });
		await page.getByText("Copy selected bucket names to CSV", { exact: true }).click();
		await page.waitForFunction(() => localStorage.getItem("copied") === '"North\nEast"\n');
		expect(await page.evaluate(() => localStorage.getItem("copied"))).toBe('"North\nEast"\n');
		await page.locator(".gg-row").filter({ hasText: "City" }).click();
		await page.locator(".gg-row").filter({ hasText: "Country" }).click({ modifiers: ["Control"] });
		await page.locator(".gg-row").filter({ hasText: "City" }).click({ button: "right" });
		await page.getByText("Copy selected bucket names to CSV", { exact: true }).click();
		await page.waitForFunction(() => localStorage.getItem("copied") === "City\nCountry\n");
		expect(await page.evaluate(() => localStorage.getItem("copied"))).toBe("City\nCountry\n");
		await page.locator(".gg-row").filter({ hasText: "Country" }).click({ modifiers: ["Control"] });
		await page.locator(".gg-row").filter({ hasText: "City" }).click({ button: "right" });
		await page.getByText("Copy selected bucket names to CSV", { exact: true }).click();
		await page.waitForFunction(() => localStorage.getItem("copied") === "City\n");
		expect(await page.evaluate(() => localStorage.getItem("copied"))).toBe("City\n");
		await page.locator(".gg-row").filter({ hasText: "Country" }).click();
		await page.locator(".gg-row").filter({ hasText: "City" }).click({ modifiers: ["Control"] });
		await page.locator(".gg-row").filter({ hasText: "Country" }).click({ button: "right" });
		await page.getByText("Copy selected bucket names to CSV", { exact: true }).click();
		await page.waitForFunction(() => localStorage.getItem("copied") === "Country\nCity\n");
		expect(await page.evaluate(() => localStorage.getItem("copied"))).toBe("Country\nCity\n");
		await page.locator(".gg-row").filter({ hasText: "Country" }).click();
		await page.locator(".gg-row").filter({ hasText: "North" }).click({ modifiers: ["Control"] });
		await page.locator(".gg-row").filter({ hasText: "North" }).click({ button: "right" });
		await page.getByText("Copy selected bucket names to CSV", { exact: true }).click();
		await page.waitForFunction(() => localStorage.getItem("copied") === 'Country\n"North\nEast"\n');
		expect(await page.evaluate(() => localStorage.getItem("copied"))).toBe('Country\n"North\nEast"\n');
		await page.locator('[data-node="City:1"] .gg-tile').click();
		await page.locator(".gg-row").filter({ hasText: "City" }).click({ button: "right" });
		await page.getByText("Copy selected bucket names to CSV", { exact: true }).click();
		await page.waitForFunction(() => localStorage.getItem("copied") === "City\n");
		expect(await page.evaluate(() => localStorage.getItem("copied"))).toBe("City\n");
		await page.getByRole("button", { name: "History" }).click();
		await page.getByText("Copied bucket name to CSV", { exact: true }).first().waitFor();
	} finally {
		await browser.close();
	}
});
