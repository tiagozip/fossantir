import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium, type Page } from "playwright-core";

let browser: Browser;
let page: Page;

beforeAll(async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	const js = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!js) throw new Error("Missing Explorer fixture");
	browser = await chromium.launch();
	page = await browser.newPage();
	const type = { apiName: "records", displayName: "Record", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } };
	await page.route("http://localhost/**", (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/workspace/objectExplorer") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script src="/fixture.js"></script>' });
		if (path === "/fixture.js") return js.text().then((body) => route.fulfill({ contentType: "text/javascript", body }));
		if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [type] } });
		if (path.endsWith("/objects/records")) return route.fulfill({ json: { totalCount: "1", data: [{ __apiName: "records", __primaryKey: "key/with &?#", name: "abcdefg" }] } });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto("http://localhost/workspace/objectExplorer?type=records", { waitUntil: "domcontentloaded" });
}, 240_000);

afterAll(async () => { await browser?.close(); });

test("dragging a Results title publishes its object URI without selecting the row", async () => {
	const title = page.locator(".gx-title-cell a").first();
	await title.waitFor();
	await page.evaluate(() => {
		const target = document.createElement("div");
		target.id = "uri-drop";
		target.style.cssText = "position:fixed;right:0;top:0;padding:30px;z-index:999";
		target.textContent = "Drop here";
		target.addEventListener("dragover", (event) => event.preventDefault());
		target.addEventListener("drop", (event) => {
			event.preventDefault();
			target.dataset.uri = event.dataTransfer?.getData("text/uri-list");
		});
		document.body.append(target);
	});
	const target = page.locator("#uri-drop");
	try {
		await title.dragTo(target);
		const dropped = new URL((await target.getAttribute("data-uri")) ?? "");
		expect(dropped.origin).toBe(new URL(page.url()).origin);
		expect(dropped.pathname).toBe("/workspace/dossier");
		expect(dropped.searchParams.get("object")).toBe("records/key/with &?#");
		expect(await page.locator(".gx-table tbody tr.gx-selected").count()).toBe(0);
	} finally {
		await target.evaluate((node) => node.remove());
	}
});

test("filter history stops after five undo clicks and drops the redo branch after a new filter", async () => {
	const input = page.getByRole("textbox", { name: "Search properties" });
	const undo = page.getByRole("button", { name: "Undo", exact: true });
	const redo = page.getByRole("button", { name: "Redo", exact: true });
	for (const term of "abcdef") {
		await input.fill(term);
		await input.press("Enter");
	}
	for (let i = 0; i < 5; i++) await undo.click();
	expect(await undo.isDisabled()).toBe(true);
	expect(await page.locator(".gx-xp-step-text").allInnerTexts()).toEqual(['Keeping objects with keywords "a"']);
	await redo.click();
	await input.fill("g");
	await input.press("Enter");
	expect(await redo.isDisabled()).toBe(true);
	expect(await page.locator(".gx-xp-step-text").allInnerTexts()).toEqual(["a", "b", "g"].map((term) => `Keeping objects with keywords "${term}"`));
});
