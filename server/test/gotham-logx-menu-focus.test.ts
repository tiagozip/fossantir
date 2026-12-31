import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("LogX filter Escape followed immediately by Tab leaves closing menus inert", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-menu-focus-"));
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
			const data = path.endsWith("/stores") ? [{ __primaryKey: "1", city: "Harbor", lat: 40, lon: 0 }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Cable", category: "Hardware" }] : path.endsWith("/orders") ? [{ __primaryKey: "1", product_id: "p", ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		for (const width of [1280, 320]) {
			await page.setViewportSize({ width, height: 720 });
		for (const [label, nextLabel] of [["All stores", "All categories"], ["All categories", "Board view"]]) {
			const trigger = page.getByRole("button", { name: label, exact: true });
			for (const reverse of [false, true]) {
				for (const attempt of Array.from({ length: 5 }, (_, index) => index)) {
					await trigger.press("Enter");
					await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
					await page.keyboard.press("Escape");
					await page.keyboard.press(reverse ? "Shift+Tab" : "Tab");
					await page.waitForTimeout(350);
					const active = await page.evaluate(() => ({ text: document.activeElement?.textContent?.trim(), label: document.activeElement?.getAttribute("aria-label"), menu: Boolean(document.activeElement?.closest(".bp6-popover")), body: document.activeElement === document.body }));
					expect({ label, reverse, attempt, menu: active.menu, body: active.body }).toEqual({ label, reverse, attempt, menu: false, body: false });
					if (!reverse) expect(active.label ?? active.text).toBe(nextLabel);
					else expect(active.label ?? active.text).toBe(label === "All stores" ? "Search shipments" : "All stores");
				}
			}
		}
		}
		for (const index of [0, 1]) {
			const trigger = page.locator(".gx-wb-drop").nth(index);
			await trigger.click();
			await page.locator(".gx-lx-filter-menu:visible").waitFor();
			await trigger.focus();
			await page.keyboard.press("Escape");
			await page.locator(".gx-lx-filter-menu:visible").waitFor({ state: "hidden", timeout: 3000 });
			await page.waitForTimeout(350);
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
			await trigger.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
			await page.keyboard.press("ArrowDown");
			expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-checked"))).toBe("false");
			await page.keyboard.press("Home");
			expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-checked"))).toBe("true");
			await page.keyboard.press("Escape");
			await page.waitForTimeout(350);
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
			await trigger.click();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
			await page.locator(".gx-wb-drop").nth(1 - index).locator("svg").click();
			await page.waitForTimeout(350);
			expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe(index === 0 ? "All categories" : "All stores");
			await page.keyboard.press("Escape");
			await page.waitForTimeout(350);
		}
		for (const index of [0, 1]) {
			const trigger = page.locator(".gx-wb-drop").nth(index);
			await trigger.press("Enter");
			await page.locator(".gx-lx-filter-menu:visible").waitFor();
			await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
			await page.keyboard.press("Escape");
			await page.locator(".gx-lx-filter-menu:visible").waitFor({ state: "hidden", timeout: 3000 });
			await page.waitForTimeout(350);
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
		}
		for (const index of [0, 1]) {
			for (const [activation, traversal] of [["Enter", "Tab"], ["Space", "Shift+Tab"]] as const) {
				const trigger = page.locator(".gx-wb-drop").nth(index);
				await trigger.press("Enter");
				await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
				await page.keyboard.press("ArrowDown");
				await page.keyboard.press(activation);
				await page.keyboard.press(traversal);
				await page.waitForTimeout(350);
				const expected = traversal === "Tab" ? (index === 0 ? "All categories" : "Clear filters") : index === 0 ? "Search shipments" : "All stores";
				expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim())).toBe(expected);
				await page.getByRole("button", { name: "Clear filters", exact: true }).click();
			}
		}
		for (const [index, choice] of [[0, "Harbor #1"], [1, "Hardware"]] as const) {
			const trigger = page.locator(".gx-wb-drop").nth(index);
			await trigger.click();
			await page.getByRole("menuitemradio", { name: choice, exact: true }).click();
			await page.locator(".gx-lx-filter-menu:visible").waitFor({ state: "hidden" });
			await page.waitForTimeout(350);
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
			await trigger.click();
			const search = page.getByRole("textbox", { name: "Search shipments" });
			await search.click();
			await page.waitForTimeout(350);
			expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
			await page.getByRole("button", { name: "Clear filters", exact: true }).click();
		}
		for (const index of [0, 1]) {
			const trigger = page.locator(".gx-wb-drop").nth(index);
			await page.evaluate(() => {
				const observer = new MutationObserver(() => {
					if (!document.querySelector(".bp6-portal:not([inert]) .gx-lx-filter-menu")) return;
					observer.disconnect();
					document.querySelector<HTMLInputElement>('[aria-label="Search shipments"]')?.focus();
				});
				observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["inert"] });
			});
			await trigger.press("Enter");
			const search = page.getByRole("textbox", { name: "Search shipments" });
			await page.locator(".gx-lx-filter-menu:visible").waitFor();
			await page.waitForTimeout(350);
			expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
			await page.keyboard.press("Escape");
			await page.locator(".gx-lx-filter-menu:visible").waitFor({ state: "hidden" });
			expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
		}
		for (const index of [0, 1]) {
			for (const [traversal, expected] of [["Tab", index === 0 ? "All categories" : "Board view"], ["Shift+Tab", index === 0 ? "Search shipments" : "All stores"]] as const) {
				const trigger = page.locator(".gx-wb-drop").nth(index);
				await trigger.press("Enter");
				await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
				await page.keyboard.press(traversal);
				await page.waitForTimeout(350);
				const active = await page.evaluate(() => ({ open: [...document.querySelectorAll(".gx-lx-filter-menu")].filter((menu) => menu.getClientRects().length).length, menu: Boolean(document.activeElement?.closest(".bp6-popover")), text: document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim() }));
				expect(active).toEqual({ open: 0, menu: false, text: expected });
			}
		}
		for (const index of [0, 1]) {
			const trigger = page.locator(".gx-wb-drop").nth(index);
			await trigger.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
			await page.getByRole("textbox", { name: "Search shipments" }).focus();
			await page.keyboard.press("Escape");
			await page.waitForTimeout(350);
			expect(await page.getByRole("textbox", { name: "Search shipments" }).evaluate((element) => element === document.activeElement)).toBe(true);
		}
		for (const index of [0, 1]) {
			const trigger = page.locator(".gx-wb-drop").nth(index);
			await trigger.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
			await page.getByRole("textbox", { name: "Search shipments" }).focus();
			const prevented = await page.evaluate(() => {
				const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true });
				document.activeElement?.dispatchEvent(event);
				return event.defaultPrevented;
			});
			expect(prevented).toBe(false);
			await page.waitForTimeout(350);
			expect(await page.locator(".gx-lx-filter-menu:visible").count()).toBe(1);
			await page.keyboard.press("Escape");
			await page.locator(".gx-lx-filter-menu:visible").waitFor({ state: "hidden" });
		}
		for (const index of [0, 1]) {
			await page.locator(".gx-wb-drop").nth(index).click();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
			await page.evaluate(() => {
				document.querySelector<HTMLInputElement>('[aria-label="Search shipments"]')?.click();
				document.querySelector<HTMLButtonElement>('[aria-label="Board view"]')?.focus();
			});
			await page.waitForTimeout(350);
			expect(await page.getByRole("button", { name: "Board view", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		}
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 600_000);
