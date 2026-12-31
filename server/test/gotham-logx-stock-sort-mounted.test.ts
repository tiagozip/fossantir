import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("stock headers sort the table and expose aria-sort", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-sort-"));
	const resource: { browser?: Browser } = {};
	try {
		const browser = await chromium.launch();
		resource.browser = browser;
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		const page = await browser.newPage();
		const statuses: Record<string, string> = { "1": "placed" };
		await page.route("http://logx.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "s1", city: "Lisbon" }, { __primaryKey: "s2", city: "Faro" }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Backpack", category: "Travel" }, { __primaryKey: "q", name: "Stove", category: "Camp" }] : path.endsWith("/orders") ? Object.entries(statuses).map(([id, status]) => ({ __primaryKey: id, product_id: "p", store_id: "s1", quantity: 1, ordered_at: "2026-01-01", status })) : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		await page.getByRole("button", { name: "Stock levels" }).click();
		const header = (name: string) => page.locator("th", { has: page.getByRole("button", { name, exact: true }) });
		const column = (index: number) => page.locator(`tbody tr td:nth-child(${index})`).allInnerTexts();
		await header("Store").waitFor();
		expect(await header("Store").getAttribute("aria-sort")).toBe("none");
		await header("Store").getByRole("button").click();
		expect(await header("Store").getAttribute("aria-sort")).toBe("ascending");
		const ascending = await column(1);
		expect(ascending).toEqual([...ascending].sort((a, b) => a.localeCompare(b)));
		expect(ascending[0]).toBe("Faro");
		await header("Store").getByRole("button").click();
		expect(await header("Store").getAttribute("aria-sort")).toBe("descending");
		expect((await column(1))[0]).toBe("Lisbon");
		await header("On hand").getByRole("button").click();
		expect(await header("Store").getAttribute("aria-sort")).toBe("none");
		expect(await header("On hand").getAttribute("aria-sort")).toBe("ascending");
		const levels = (await column(4)).map((text) => Number(text.trim()));
		expect(levels).toEqual([...levels].sort((a, b) => a - b));
		await header("On hand").getByRole("button").click();
		await header("On hand").getByRole("button").click();
		expect(await header("On hand").getAttribute("aria-sort")).toBe("none");
		await page.getByRole("button", { name: "Store", exact: true }).first().focus();
		await page.keyboard.press("Enter");
		expect(await header("Store").getAttribute("aria-sort")).toBe("ascending");
		const row = page.locator("tbody tr").first();
		await row.focus();
		for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
			for (const key of ["Enter", " "]) {
				const accepted = await row.evaluate((element, init) => element.dispatchEvent(new KeyboardEvent("keydown", { key: init.key, bubbles: true, cancelable: true, ...init.options })), { options, key });
				expect(accepted).toBe(true);
				expect(await row.evaluate((element) => element === document.activeElement)).toBe(true);
				expect(await page.getByRole("button", { name: "Stock levels" }).getAttribute("aria-pressed")).toBe("true");
			}
		}
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector('[aria-label="Map view"]')?.getAttribute("aria-pressed") === "true");
		expect(await page.getByRole("button", { name: "Map view" }).evaluate((element) => element === document.activeElement)).toBe(true);
	} finally {
		await resource.browser?.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
