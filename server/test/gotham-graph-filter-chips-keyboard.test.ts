import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("filter chips remove from the keyboard and Clear filters hands focus to the Finder", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const type = (apiName: string) => ({ apiName, displayName: apiName, primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } });
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [type("Person"), type("City")] } });
			const match = path.match(/\/objects\/(Person|City)\/(\d)$/);
			if (match) return route.fulfill({ json: { __apiName: match[1], __primaryKey: match[2], name: `${match[1]}${match[2]}` } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "Person", pk: "1" }, { type: "Person", pk: "2" }, { type: "City", pk: "3" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:3"]').waitFor();
		const chips = page.getByLabel("Applied filters");
		const filterToPeople = async () => {
			await page.locator('[data-node="Person:1"]').click();
			await page.locator(".gg-row").first().click({ button: "right" });
			await page.getByText("Filter to", { exact: true }).click();
			await chips.waitFor();
			expect(await page.locator("[data-node]").count()).toBeLessThan(3);
		};
		const finderFocused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Find objects to add");

		for (const key of ["Enter", "Space"]) {
			await filterToPeople();
			await chips.locator(".bp6-tag-remove").focus();
			await page.keyboard.press(key);
			await page.waitForFunction(() => document.querySelectorAll("[data-node]").length === 3);
			expect(await chips.count()).toBe(0);
		}

		await filterToPeople();
		await chips.getByRole("button", { name: "Clear filters" }).focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length === 3);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Find objects to add");
		expect(await finderFocused()).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);
