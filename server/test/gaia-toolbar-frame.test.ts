import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";

test("Gaia authoring controls preserve desktop basemap anchors and stay reachable", async () => {
	const { chromium } = await import(playwrightPath);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
		const styles = await Promise.all([
			"node_modules/@blueprintjs/core/lib/css/blueprint.css",
			"web/gotham/gotham.css",
			"web/gotham/gaia-object.css",
			"web/gotham/gaia-frame.css",
		].map((path) => Bun.file(join(root, path)).text()));
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>* { box-sizing: border-box } body { margin: 0 }</style><style>${styles.join("\n")}</style><main style="height:calc(100dvh - 32px);margin-top:32px"><div class="gx-gaia"><div class="gx-gaia-body"><aside class="gx-left"></aside><section class="gx-map-area"><div class="gx-map"><div class="gx-map-ui"><div class="gx-float-col"><div class="gx-object-toolbar"><button class="bp6-button bp6-minimal">Draw annotation</button><button class="bp6-button bp6-minimal">Create object</button></div><span class="bp6-popover-target"><button class="bp6-button bp6-minimal gx-float-btn" aria-label="Basemap"><svg width="16" height="16"></svg><svg width="12" height="12"></svg></button></span><span class="bp6-popover-target"><button class="bp6-button bp6-minimal gx-float-btn" aria-label="Drawing tools"><svg width="16" height="16"></svg><svg width="12" height="12"></svg></button></span></div><div class="gx-tool-col">${Array.from({ length: 7 }, (_, i) => `<button class="gx-tool">Tool ${i}</button>`).join("")}</div><button class="gx-collapse">Collapse</button></div></div></section></div><footer class="gx-status"></footer></div></main></body></html>`);
		const basemap = page.getByRole("button", { name: "Basemap", exact: true });
		const drawing = page.getByRole("button", { name: "Drawing tools", exact: true });
		const authoring = page.locator(".gx-object-toolbar");
		expect(await basemap.boundingBox()).toMatchObject({ x: 332, y: 38, width: 49, height: 28 });
		expect(await drawing.boundingBox()).toMatchObject({ x: 332, y: 70, width: 49, height: 28 });
		expect(await authoring.boundingBox()).toMatchObject({ x: 392, y: 38 });
		await authoring.evaluate((element: HTMLElement) => {
			const select = document.createElement("select");
			select.setAttribute("aria-label", "Create object type");
			select.innerHTML = '<option>A long writable object type</option>';
			element.append(select);
		});
		for (const width of [1920, 1280, 1200, 1199, 760, 390, 320]) {
			await page.setViewportSize({ width, height: 720 });
			const bounds = await authoring.boundingBox();
			const base = await basemap.boundingBox();
			expect(bounds).not.toBeNull();
			expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(width);
			if (width >= 1200) {
				expect(base).toMatchObject({ x: 332, y: 38, width: 49 });
				expect(await drawing.boundingBox()).toMatchObject({ x: 332, y: 70, width: 49 });
				expect(bounds?.x).toBeGreaterThan((base?.x ?? 0) + (base?.width ?? 0));
				expect(await page.locator(".gx-map").evaluate((element: HTMLElement) => {
					const bounds = element.getBoundingClientRect();
					return document.elementFromPoint(bounds.x + 120, bounds.y + 58) === element;
				})).toBe(true);
			} else {
				expect(base?.y).toBeGreaterThanOrEqual((bounds?.y ?? 0) + (bounds?.height ?? 0));
			}
			if (width <= 640) {
				await page.locator(".gx-left").evaluate((element: HTMLElement) => { element.style.display = "none"; });
				const floating = await page.locator(".gx-float-col").boundingBox();
				expect(floating?.x).toBeGreaterThanOrEqual(0);
				expect((floating?.x ?? 0) + (floating?.width ?? 0)).toBeLessThanOrEqual(width);
			}
			await basemap.click({ trial: true, timeout: 5000 });
			await drawing.click({ trial: true, timeout: 5000 });
			await page.getByRole("button", { name: "Create object", exact: true }).click({ trial: true, timeout: 5000 });
			await page.getByLabel("Create object type").click({ trial: true, timeout: 5000 });
		}
		for (const [width, height] of [[1199, 340], [641, 371], [1199, 385], [641, 385], [1199, 386]]) {
			await page.setViewportSize({ width, height });
			await page.locator(".gx-left").evaluate((element: HTMLElement) => { element.style.removeProperty("display"); });
			await basemap.click({ trial: true, timeout: 5000 });
			await drawing.click({ trial: true, timeout: 5000 });
			for (const name of ["Tool 0", "Tool 6", "Collapse"]) await page.getByRole("button", { name, exact: true }).click({ trial: true, timeout: 5000 });
		}
		await page.setViewportSize({ width: 1280, height: 720 });
		await page.locator(".gx-left").evaluate((element: HTMLElement) => { element.style.removeProperty("display"); });
		await authoring.evaluate((element: HTMLElement) => {
			const error = document.createElement("div");
			error.setAttribute("role", "alert");
			error.innerHTML = 'Object types could not be loaded <button class="bp6-button">Retry</button>';
			element.after(error);
			const edit = document.createElement("button");
			edit.className = "bp6-button";
			edit.textContent = "Edit selection";
			error.after(edit);
		});
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		const errorBounds = await page.getByRole("alert").boundingBox();
		const authoringBounds = await authoring.boundingBox();
		expect(errorBounds?.y).toBeGreaterThanOrEqual((authoringBounds?.y ?? 0) + (authoringBounds?.height ?? 0));
		await retry.click({ trial: true, timeout: 5000 });
		await page.getByRole("button", { name: "Edit selection", exact: true }).click({ trial: true, timeout: 5000 });
		expect(await basemap.boundingBox()).toMatchObject({ x: 332, y: 38 });
		expect(await drawing.boundingBox()).toMatchObject({ x: 332, y: 70 });
	} finally {
		await browser.close();
	}
});
