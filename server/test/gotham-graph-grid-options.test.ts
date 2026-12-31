import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("grid options stagger odd rows and constrain the grid to fixed columns", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const keys = ["1", "2", "3", "4", "5", "6"];
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "Person", displayName: "Person", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } }] } });
			const match = path.match(/\/objects\/Person\/(\d)$/);
			if (match) return route.fulfill({ json: { __apiName: "Person", __primaryKey: match[1], name: `P${match[1]}` } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate((pks) => localStorage.setItem("gotham.workspace", JSON.stringify(pks.map((pk) => ({ type: "Person", pk })))), keys);
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Person:6"]').waitFor();
		const centers = () => page.locator("[data-node]").evaluateAll((all) => all.map((node) => {
			const box = node.querySelector(".gg-tile")?.getBoundingClientRect();
			return { x: Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2), y: Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2) };
		}));
		const rowsOf = (points: { x: number; y: number }[]) => {
			const map = new Map<number, number[]>();
			for (const point of points) map.set(point.y, [...(map.get(point.y) ?? []), point.x].sort((a, b) => a - b));
			return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([, xs]) => xs);
		};
		const layoutMenu = async (name: string) => {
			await page.getByRole("button", { name: "Layout" }).first().click();
			await page.getByRole("menuitem", { name }).click();
			await page.waitForTimeout(200);
		};
		const openOptions = async () => {
			await layoutMenu("Layout options…");
			await page.locator(".gg-layout-options").waitFor();
			await page.waitForFunction(() => !document.querySelector(".bp6-overlay-enter, .bp6-overlay-appear, .bp6-overlay-enter-active, .bp6-overlay-appear-active"));
		};
		const stagger = () => page.locator(".gg-layout-options label.bp6-switch", { hasText: "Stagger grid rows" });
		const closeOptions = async () => {
			await page.locator(".bp6-dialog-footer").getByRole("button", { name: "Close" }).click();
			await page.locator(".bp6-dialog").waitFor({ state: "detached" });
		};

		await layoutMenu("Grid");
		const plain = rowsOf(await centers());
		expect(plain.length).toBe(2);
		expect(plain[0].length).toBe(3);
		expect(plain[1][0]).toBe(plain[0][0]);

		await openOptions();
		await stagger().click();
		expect(await stagger().locator("input").isChecked()).toBe(true);
		await closeOptions();
		await layoutMenu("Grid");
		const staggered = rowsOf(await centers());
		expect(staggered.length).toBe(2);
		expect(staggered[1][0] - staggered[0][0]).toBeGreaterThan(40);

		await openOptions();
		await stagger().click();
		expect(await stagger().locator("input").isChecked()).toBe(false);
		await page.locator("#gg-grid-axis").selectOption("columns");
		await page.locator("#gg-grid-count").selectOption("2");
		await closeOptions();
		await layoutMenu("Grid");
		const twoColumns = rowsOf(await centers());
		expect(twoColumns.length).toBe(3);
		expect(twoColumns.every((row) => row.length === 2)).toBe(true);

		await openOptions();
		await page.locator("#gg-grid-axis").selectOption("rows");
		await page.locator("#gg-grid-count").selectOption("1");
		await closeOptions();
		await layoutMenu("Grid");
		const oneRow = rowsOf(await centers());
		expect(oneRow.length).toBe(1);
		expect(oneRow[0].length).toBe(6);
	} finally {
		await browser.close();
	}
}, 240_000);
