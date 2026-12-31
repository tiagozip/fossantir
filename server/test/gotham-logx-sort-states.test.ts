import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("LogX sorted Stock states keep keyboard focus and survive empty filter recovery", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-sort-states-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.route("http://logx.test/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "1", city: "Lisbon" }, { __primaryKey: "2", city: "Faro" }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Cable", category: "Hardware" }, { __primaryKey: "q", name: "Tent", category: "Camping" }] : path.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "p", ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		await page.getByRole("button", { name: "Stock levels", exact: true }).click();
		const header = page.locator("th").filter({ has: page.getByRole("button", { name: "Store", exact: true }) });
		const sort = header.getByRole("button", { name: "Store", exact: true });
		const search = page.getByRole("textbox", { name: "Search shipments" });
		const focused = () => sort.evaluate((element) => element === document.activeElement);
		const cities = () => page.locator("tbody tr td:first-child").allInnerTexts();
		for (const width of [1280, 320]) {
			await page.setViewportSize({ width, height: 720 });
			await sort.focus();
			await page.keyboard.press("Enter");
			expect(await header.getAttribute("aria-sort")).toBe("ascending");
			expect(await focused()).toBe(true);
			expect(await sort.evaluate((element) => ({ visible: element.matches(":focus-visible"), style: getComputedStyle(element).outlineStyle, width: getComputedStyle(element).outlineWidth }))).toEqual({ visible: true, style: "solid", width: "2px" });
			expect(await cities()).toEqual(["Faro", "Faro", "Lisbon", "Lisbon"]);
			await page.keyboard.press("Space");
			expect(await header.getAttribute("aria-sort")).toBe("descending");
			expect(await focused()).toBe(true);
			expect(await cities()).toEqual(["Lisbon", "Lisbon", "Faro", "Faro"]);
			await search.fill("no matching inventory");
			await page.getByText("No stock lines match", { exact: true }).waitFor();
			expect(await page.locator("th").count()).toBe(0);
			await page.getByRole("button", { name: "Clear filters", exact: true }).click();
			expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
			expect(await cities()).toEqual(["Lisbon", "Lisbon", "Faro", "Faro"]);
			await page.getByRole("button", { name: "Board view", exact: true }).click();
			await page.getByRole("button", { name: "Stock levels", exact: true }).click();
			expect(await header.getAttribute("aria-sort")).toBe("descending");
			expect(await cities()).toEqual(["Lisbon", "Lisbon", "Faro", "Faro"]);
			await sort.focus();
			await page.keyboard.press("Enter");
			expect(await header.getAttribute("aria-sort")).toBe("none");
			expect(await focused()).toBe(true);
			expect(await cities()).toEqual(["Lisbon", "Lisbon", "Faro", "Faro"]);
		}
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
