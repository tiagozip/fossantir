import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("shipment cards expose selected state after keyboard selection and closing details", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-card-"));
	const resource: { browser?: Browser } = {};
	try {
		const browser = await chromium.launch();
		resource.browser = browser;
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage();
		await page.route("http://logx.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "1234".repeat(20), city: "Lisbon".repeat(40) }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Backpack", category: "Travel" }] : path.endsWith("/orders") ? ["1", "2"].map((id) => ({ __primaryKey: id, product_id: "p", quantity: 1, ordered_at: "2026-01-01", status: "placed" })) : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		const cards = page.locator(".gx-lx-card");
		await cards.first().waitFor();
		expect(await cards.first().getAttribute("aria-pressed")).toBe("false");
		await cards.first().focus();
		for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
			for (const key of ["Enter", " "]) {
				for (const type of ["keydown", "keyup"]) {
					const accepted = await cards.first().evaluate((element, init) => element.dispatchEvent(new KeyboardEvent(init.type, { key: init.key, bubbles: true, cancelable: true, ...init.options })), { options, key, type });
					expect(accepted).toBe(true);
					expect(await cards.first().getAttribute("aria-pressed")).toBe("false");
				}
			}
		}
		await page.keyboard.press("Enter");
		expect(await cards.first().getAttribute("aria-pressed")).toBe("true");
		expect(await page.locator('.gx-lx-steps [aria-current="step"]').count()).toBe(1);
		expect(await page.locator('.gx-lx-steps [aria-current="step"]').innerText()).toBe("Ordered");
		const packed = page.getByRole("button", { name: "Packed", exact: true });
		await packed.focus();
		for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
			for (const key of ["Enter", " "]) {
				for (const type of ["keydown", "keyup"]) {
					const accepted = await packed.evaluate((element, init) => element.dispatchEvent(new KeyboardEvent(init.type, { key: init.key, bubbles: true, cancelable: true, ...init.options })), { options, key, type });
					expect(accepted).toBe(true);
					expect(await page.locator('.gx-lx-steps [aria-current="step"]').innerText()).toBe("Ordered");
				}
			}
		}
		await cards.nth(1).click();
		expect(await cards.first().getAttribute("aria-pressed")).toBe("false");
		expect(await cards.nth(1).getAttribute("aria-pressed")).toBe("true");
		await page.getByRole("button", { name: "Close details" }).click();
		expect(await cards.nth(1).getAttribute("aria-pressed")).toBe("false");
		expect(await cards.nth(1).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.getByRole("button", { name: "Stock levels" }).click();
		const meter = page.locator(".gx-lx-num .bp6-progress-bar").first();
		await page.getByRole("button", { name: "Board view" }).click();
		await cards.first().click();
		await page.getByRole("button", { name: "Map view" }).click();
		await page.getByRole("button", { name: "Close details" }).click();
		expect(await page.getByRole("button", { name: "Map view" }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.getByRole("button", { name: "Board view" }).click();
		await cards.first().click();
		await page.getByRole("button", { name: "Stock levels" }).click();
		await page.getByRole("button", { name: "Close details" }).click();
		expect(await page.getByRole("button", { name: "Stock levels" }).evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await meter.getAttribute("aria-hidden")).toBe("true");
		expect(await meter.evaluate((element) => element.classList.contains("bp6-no-animation"))).toBe(true);
		expect(await page.getByRole("progressbar").count()).toBe(0);
		const quantity = Number((await page.locator(".gx-lx-num").first().innerText()).trim());
		expect(Number.isInteger(quantity)).toBe(true);
		await page.evaluate(() => {
			document.documentElement.classList.add("bp6-dark");
			document.body.classList.add("bp6-dark");
		});
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) {
			await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		}
		const aside = await page.locator(".gx-lx-side").evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth }));
		expect(aside.scroll).toBe(aside.client);
		expect(await page.locator(".gx-lx-store-name").evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
		expect(await page.locator(".gx-lx-store-row").getAttribute("aria-label") ?? await page.locator(".gx-lx-store-row").innerText()).toContain("Lisbon".repeat(40));
		await page.getByRole("button", { name: "Board view" }).click();
		const heading = await page.locator(".gx-lx-group-head").first().evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth }));
		expect(heading.scroll).toBe(heading.client);
		expect(await page.locator(".gx-lx-group-head .gx-wb-group-label").first().innerText()).toBe("Lisbon".repeat(40));
	} finally {
		try {
			await resource.browser?.close();
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	}
});
