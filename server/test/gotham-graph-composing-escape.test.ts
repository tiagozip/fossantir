import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("Escape or Enter during IME composition does not close or submit the finder results and graph dialogs", async () => {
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
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [
				{ apiName: "org", displayName: "Organization", primaryKey: "id", properties: {} },
				{ apiName: "person", displayName: "Person", primaryKey: "id", properties: {} },
			] } });
			if (path.endsWith("/org/outgoingLinkTypes")) return route.fulfill({ json: { data: [{ apiName: "staff", displayName: "Staff", objectTypeApiName: "person", cardinality: "MANY" }] } });
			if (path.endsWith("/objects/org/1")) return route.fulfill({ json: { __apiName: "org", __primaryKey: "1", __title: "Halden" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "org", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const cdp = await page.context().newCDPSession(page);
		const compose = async (selector: ReturnType<typeof page.locator>, key = "Escape") => {
			await selector.focus();
			await cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
			await page.keyboard.press(key);
			await page.waitForTimeout(600);
			await cdp.send("Input.insertText", { text: "" });
		};
		const finder = page.getByLabel("Find objects to add");
		await finder.fill("zz");
		await page.locator(".gg-import").waitFor();
		await compose(finder);
		expect(await page.locator(".gg-import").isVisible()).toBe(true);
		await finder.press("Escape");
		await page.locator(".gg-import").waitFor({ state: "hidden" });

		await page.locator('[data-node="org:1"] .gg-tile').click();
		await page.locator('[data-node="org:1"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Search around" }).hover();
		await page.getByRole("menuitem", { name: "Create new search…" }).click();
		const search = page.getByRole("dialog", { name: "Create new search" });
		await search.waitFor();
		await compose(search.getByRole("textbox", { name: "Matching" }));
		expect(await search.isVisible()).toBe(true);
		await compose(search.getByRole("textbox", { name: "Matching" }), "Enter");
		expect(await search.isVisible()).toBe(true);
		await page.keyboard.press("Escape");
		await search.waitFor({ state: "hidden" });

		await page.locator('[data-node="org:1"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Edit label…" }).click();
		const label = page.getByRole("dialog", { name: "Edit label" });
		await label.waitFor();
		await compose(label.getByRole("textbox", { name: "Object label" }));
		expect(await label.isVisible()).toBe(true);
		await compose(label.getByRole("textbox", { name: "Object label" }), "Enter");
		expect(await label.isVisible()).toBe(true);
		expect(await page.locator('[data-node="org:1"] .gg-label').textContent()).toBe("Halden");
		await page.keyboard.press("Escape");
		await label.waitFor({ state: "hidden" });
	} finally {
		await browser.close();
	}
}, 300000);
