import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("export selection to Excel and export all visible to Excel download workbook files with the object rows", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston", region: "East" } });
			if (path.endsWith("/objects/City/2")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "2", __title: "Denver", region: "West" } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: { region: { displayName: "Region", dataType: { type: "string" } } } }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }, { type: "City", pk: "2" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:2"]').waitFor();
		await page.locator(".gg-row").filter({ hasText: "City" }).click();
		const [download] = await Promise.all([
			page.waitForEvent("download"),
			page.locator(".gg-row").filter({ hasText: "City" }).click({ button: "right" }).then(() => page.getByText("Export all visible to Excel", { exact: true }).click()),
		]);
		expect(download.suggestedFilename()).toBe("Untitled graph histogram.xlsx");
		const path = await download.path();
		if (!path) throw new Error("No download path");
		const bytes = await Bun.file(path).arrayBuffer();
		expect(bytes.byteLength).toBeGreaterThan(0);
		const XLSX = await import("xlsx");
		const book = XLSX.read(new Uint8Array(bytes), { type: "array" });
		const rows: Record<string, string>[] = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]]);
		expect(rows).toHaveLength(2);
		expect(rows.map((row) => row.Title).sort()).toEqual(["Boston", "Denver"]);
		expect(rows.every((row) => row.Type === "City")).toBe(true);
		const [picked] = await Promise.all([
			page.waitForEvent("download"),
			page.locator(".gg-row").filter({ hasText: "East" }).click().then(() => page.locator(".gg-row").filter({ hasText: "East" }).click({ button: "right" })).then(() => page.getByText("Export selection to Excel", { exact: true }).click()),
		]);
		const pickedPath = await picked.path();
		if (!pickedPath) throw new Error("No download path");
		const pickedBook = XLSX.read(new Uint8Array(await Bun.file(pickedPath).arrayBuffer()), { type: "array" });
		const pickedRows: Record<string, string>[] = XLSX.utils.sheet_to_json(pickedBook.Sheets[pickedBook.SheetNames[0]]);
		expect(pickedRows).toEqual([{ Type: "City", Title: "Boston", region: "East" }]);
	} finally {
		await browser.close();
	}
});
