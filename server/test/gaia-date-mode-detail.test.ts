import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("Search for date modes use a compact recessed selection", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const script = build.outputs.find((output) => output.path.endsWith(".js"));
	const styles = build.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !styles) throw new Error("Gaia build did not emit script and style assets");
	const js = await script.text();
	const fontStyle = readFileSync(join(root, "server/services/gotham.ts"), "utf8").match(/<style>(@font-face[^<]+)<\/style>/)?.[1];
	if (!fontStyle) throw new Error("Gotham shell font definitions were not found");
	const css = `${fontStyle}\n${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await styles.text()}`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (/^\/assets\/content-addressable-storage\/frontend\/[a-f0-9]{64}\.woff2$/.test(url.pathname)) return route.fulfill({ path: join(root, "bundles/frontend", url.pathname.split("/").at(-1) ?? ""), contentType: "font/woff2" });
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.getByRole("button", { name: "Search for objects", exact: true }).click();
		const fill = (button: ReturnType<typeof page.getByRole>) => button.evaluate((element) => getComputedStyle(element).backgroundColor);
		const areaModes = page.locator(".gx-geo-search-areas");
		const allArea = areaModes.getByRole("button", { name: "All", exact: true });
		const selectArea = areaModes.getByRole("button", { name: "Select", exact: true });
		await allArea.locator('svg[data-icon="globe"]').waitFor();
		await areaModes.getByRole("button", { name: "View", exact: true }).locator('svg[data-icon="zoom-to-fit"]').waitFor();
		expect(await page.locator(".gx-geo-search-head").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(29, 33, 38)");
		expect(await page.locator(".gx-geo-search").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(48, 52, 59)");
		expect(await page.locator(".gx-geo-search-count").evaluate((element) => {
			const style = getComputedStyle(element);
			return [style.color, style.fontSize, style.borderTopColor];
		})).toEqual(["rgb(246, 247, 249)", "14px", "rgb(38, 42, 48)"]);
		expect(await page.locator(".gx-geo-search-subhead").evaluate((element) => {
			const style = getComputedStyle(element);
			return [style.color, style.fontSize, style.fontWeight, style.borderTopWidth, style.borderBottomWidth];
		})).toEqual(["rgb(246, 247, 249)", "14px", "600", "0px", "0px"]);
		const typeField = page.getByRole("combobox", { name: "Search object type" });
		await typeField.blur();
		expect(await fill(typeField)).toBe("rgb(57, 62, 71)");
		const typeLabel = page.locator(".gx-geo-search > label").filter({ hasText: "Object type *" });
		expect(await typeLabel.evaluate((label) => (label as HTMLLabelElement).control?.getAttribute("aria-label"))).toBe("Search object type");
		await typeLabel.click();
		expect(await typeField.evaluate((field) => document.activeElement === field)).toBe(true);
		await typeField.blur();
		expect(await allArea.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(246, 247, 249)");
		expect(await allArea.locator(".bp6-icon").evaluate((element) => getComputedStyle(element).color)).toBe("rgb(172, 179, 190)");
		expect(await fill(allArea)).toBe("rgb(29, 33, 38)");
		expect(await fill(selectArea)).toBe("rgb(57, 62, 70)");
		await selectArea.press("Space");
		expect(await selectArea.getAttribute("aria-pressed")).toBe("true");
		expect(await fill(selectArea)).toBe("rgb(29, 33, 38)");
		expect(await fill(allArea)).toBe("rgb(57, 62, 70)");
		const footer = page.locator(".gx-geo-search-actions");
		expect(await footer.getByRole("button").allTextContents()).toEqual(["Cancel", "Search"]);
		const footerLayout = await footer.evaluate((element) => {
			const row = element.getBoundingClientRect();
			const buttons = Array.from(element.querySelectorAll("button"), (button) => button.getBoundingClientRect());
			return { gap: buttons[1].left - buttons[0].right, equal: buttons[0].width === buttons[1].width, contained: buttons.every((button) => button.left >= row.left && button.right <= row.right) };
		});
		expect(footerLayout).toEqual({ gap: 8, equal: true, contained: true });
		expect(await footer.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height))).toEqual([28, 28]);
		const staticRange = page.getByRole("button", { name: "Static range", exact: true });
		const rollingWindow = page.getByRole("button", { name: "Rolling window", exact: true });
		expect(await page.evaluate(async () => {
			const faces = await document.fonts.load("400 14px source-sans-pro");
			return faces.some((face) => face.status === "loaded");
		})).toBe(true);
		await page.mouse.move(700, 40);
		expect(await rollingWindow.locator("svg.gx-icon").count()).toBe(1);
		expect(await rollingWindow.locator("svg.gx-icon").getAttribute("width")).toBe("14");
		expect(await staticRange.getAttribute("aria-pressed")).toBe("true");
		expect(await fill(staticRange)).toBe("rgb(29, 33, 38)");
		expect(await fill(rollingWindow)).toBe("rgb(57, 62, 70)");
		expect(await staticRange.evaluate((element) => element.getBoundingClientRect().height)).toBe(28);
		expect(await staticRange.evaluate((element) => element.parentElement && getComputedStyle(element.parentElement).columnGap)).toBe("2px");
		await rollingWindow.press("Space");
		expect(await rollingWindow.getAttribute("aria-pressed")).toBe("true");
		expect(await fill(rollingWindow)).toBe("rgb(29, 33, 38)");
		expect(await fill(staticRange)).toBe("rgb(57, 62, 70)");
		await staticRange.hover();
		expect(await fill(staticRange)).not.toBe("rgb(57, 62, 70)");
		await page.mouse.move(700, 40);
		for (const width of [240, 320, 768, 1280]) {
			await page.setViewportSize({ width, height: 900 });
			expect(await footer.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
			const layout = await areaModes.evaluate((element) => {
				const row = element.getBoundingClientRect();
				const buttons = [...element.querySelectorAll("button")].map((button) => {
					const bounds = button.getBoundingClientRect();
					return { width: bounds.width, y: bounds.y, inside: bounds.left >= row.left && bounds.right <= row.right, clips: button.scrollWidth > button.clientWidth };
				});
				return { display: getComputedStyle(element).display, buttons };
			});
			expect(layout.display).toBe(width <= 360 ? "grid" : "flex");
			expect(layout.buttons).toHaveLength(4);
			expect(layout.buttons.every((button) => button.inside && !button.clips)).toBe(true);
			expect(new Set(layout.buttons.map((button) => button.y)).size).toBe(width <= 360 ? 2 : 1);
			if (width > 360) expect(new Set(layout.buttons.map((button) => button.width)).size).toBeGreaterThan(1);
			for (const button of [staticRange, rollingWindow]) {
				const bounds = await button.evaluate((element) => ({ width: element.clientWidth, scroll: element.scrollWidth, right: element.getBoundingClientRect().right }));
				expect(bounds.scroll).toBeLessThanOrEqual(bounds.width);
				expect(bounds.right).toBeLessThanOrEqual(width);
			}
			const glyph = await rollingWindow.evaluate((element) => {
				const button = element.getBoundingClientRect();
				const icon = element.querySelector("svg.gx-icon")?.getBoundingClientRect();
				const text = element.querySelector(".bp6-button-text")?.getBoundingClientRect();
				return { width: icon?.width, height: icon?.height, right: icon?.right, buttonRight: button.right, gap: icon && text ? icon.left - text.right : undefined };
			});
			expect(glyph.width).toBe(14);
			expect(glyph.height).toBe(14);
			expect(glyph.right).toBeLessThan(glyph.buttonRight);
			expect(glyph.gap).toBeGreaterThan(0);
		}
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "globe" })));
		await page.locator(".gx-clock").waitFor();
		for (const width of [240, 361, 390, 480, 640]) {
			await page.setViewportSize({ width, height: 900 });
			const dimensions = await areaModes.evaluate((element) => ({ width: element.clientWidth, scroll: element.scrollWidth }));
			expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width);
		}
	} finally {
		await browser.close();
	}
}, 240_000);
