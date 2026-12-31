import { expect, test } from "bun:test";
import { Button, NonIdealState } from "@blueprintjs/core";
import { chromium } from "playwright";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = new URL("../../", import.meta.url);

test("loading and error views fill the available workspace at desktop and narrow sizes", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"><div class="gx-shell"><header style="height:32px;flex:none"></header><main class="gx-main"><div class="gx-lx-loading"><div class="bp6-spinner" style="width:24px;height:24px"></div></div></main></div></div></body></html>');
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(new URL(path, root)).text() });
		for (const viewport of [{ width: 1920, height: 1080 }, { width: 320, height: 320 }]) {
			await page.setViewportSize(viewport);
			const workspace = (await page.locator(".gx-main").boundingBox())!;
			const loading = (await page.locator(".gx-lx-loading").boundingBox())!;
			const spinner = (await page.locator(".bp6-spinner").boundingBox())!;
			expect(loading.height).toBe(workspace.height);
			expect(loading.width).toBe(workspace.width);
			expect(spinner.x + spinner.width / 2).toBe(workspace.x + workspace.width / 2);
			expect(spinner.y + spinner.height / 2).toBe(workspace.y + workspace.height / 2);
		}
		const markup = renderToStaticMarkup(createElement(NonIdealState, { className: "gx-lx-error", icon: "error", title: "Could not load shipments", description: "Check your connection and try again.", action: createElement(Button, { text: "Try again" }) }));
		await page.locator(".gx-main").evaluate((main, html) => { main.innerHTML = html; }, markup);
		for (const viewport of [{ width: 1920, height: 1080 }, { width: 320, height: 320 }, { width: 1280, height: 160 }]) {
			await page.setViewportSize(viewport);
			const workspace = (await page.locator(".gx-main").boundingBox())!;
			const error = (await page.locator(".bp6-non-ideal-state").boundingBox())!;
			const action = (await page.getByRole("button", { name: "Try again" }).boundingBox())!;
			expect(error.height).toBe(workspace.height);
			expect(error.width).toBe(workspace.width);
			expect(await page.locator(".gx-lx-error").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
			if (viewport.height < 320) {
				expect(await page.locator(".gx-lx-error").evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
				await page.getByRole("button", { name: "Try again" }).focus();
				expect(await page.getByRole("button", { name: "Try again" }).evaluate((element) => element === document.activeElement)).toBe(true);
				const scrolled = (await page.getByRole("button", { name: "Try again" }).boundingBox())!;
				expect(scrolled.y).toBeGreaterThanOrEqual(workspace.y);
				expect(scrolled.y + scrolled.height).toBeLessThanOrEqual(workspace.y + workspace.height);
				expect(await page.locator(".gx-lx-error").evaluate((element) => element.scrollTop > 0)).toBe(true);
			} else {
				expect(action.y + action.height).toBeLessThanOrEqual(workspace.y + workspace.height);
			}
		}
	} finally {
		await browser.close();
	}
});
