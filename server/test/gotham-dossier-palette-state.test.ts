import { expect, test } from "bun:test";
import { chromium } from "playwright";

const mount = async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	return Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(build.outputs[0], { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers/report") return Response.json({ id: "report", title: "Report", objects: [], content: [{ type: "p", spans: [{ text: "Report body" }] }] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
};

test.each([1165, 320])("closing color palettes cannot format text at %d px", async (width) => {
	const server = await mount();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		await page.goto(`${server.url}workspace/dossier?dossier=report`);
		for (const label of ["Text color", "Highlight color"]) {
			await page.locator(".gx-ds-doc p").evaluate((element) => {
				const range = document.createRange();
				range.selectNodeContents(element);
				getSelection()?.removeAllRanges();
				getSelection()?.addRange(range);
			});
			await page.getByRole("button", { name: label, exact: true }).click();
			const palette = page.getByRole("group", { name: label, exact: true });
			await palette.waitFor();
			for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
				await palette.evaluate((element, options) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", ...options, bubbles: true, cancelable: true })), options);
				await page.waitForTimeout(300);
				expect(await palette.isVisible()).toBe(true);
			}
			await palette.evaluate((element) => {
				element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
				element.querySelector<HTMLButtonElement>("button:nth-child(2)")?.click();
			});
			await palette.waitFor({ state: "hidden" });
			expect(await page.locator(".gx-ds-doc p").evaluate((element) => element.innerHTML)).toBe("Report body");
			const trigger = page.getByRole("button", { name: label, exact: true });
			await trigger.focus();
			await trigger.press("Enter");
			await page.keyboard.press("Shift+Tab");
			await palette.waitFor({ state: "hidden", timeout: 3000 });
			const back = label === "Text color" ? "Strikethrough" : "Text color";
			expect(await page.getByRole("button", { name: back, exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
			await trigger.focus();
			await trigger.press("Enter");
			await palette.waitFor({ state: "visible" });
			await page.keyboard.press("Tab");
			expect(await palette.getByRole("button").first().evaluate((element) => element === document.activeElement)).toBe(true);
			await page.keyboard.press("Tab");
			expect(await palette.getByRole("button").nth(1).evaluate((element) => element === document.activeElement)).toBe(true);
			await page.keyboard.press("Escape");
			await palette.waitFor({ state: "hidden" });
			for (const key of ["Tab", "Shift+Tab"]) {
				await page.getByRole("button", { name: label, exact: true }).click();
				const edge = key === "Tab" ? palette.getByRole("button").last() : palette.getByRole("button").first();
				await edge.focus();
				await page.keyboard.press(key);
				await palette.waitFor({ state: "hidden", timeout: 3000 });
				const next = label === "Text color" ? key === "Tab" ? "Highlight color" : "Strikethrough" : key === "Tab" ? "Bulleted list" : "Text color";
				expect(await page.getByRole("button", { name: next, exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
			}
			for (const key of ["Tab", "Shift+Tab"]) {
				for (let attempt = 0; attempt < 8; attempt++) {
					await page.getByRole("button", { name: label, exact: true }).click();
					await palette.getByRole("button").first().focus();
					await page.keyboard.press("Escape");
					await page.keyboard.press(key);
					await palette.waitFor({ state: "hidden" });
					const next = label === "Text color" ? key === "Tab" ? "Highlight color" : "Strikethrough" : key === "Tab" ? "Bulleted list" : "Text color";
					expect(await page.getByRole("button", { name: next, exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
				}
			}
			await page.getByRole("button", { name: label, exact: true }).click();
			await palette.evaluate((element) => {
				element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
				(document.querySelector(`[aria-label="${element.getAttribute("aria-label")}"]`) as HTMLElement).click();
				element.querySelector<HTMLButtonElement>("button:nth-child(2)")?.click();
			});
			expect(await page.locator(".gx-ds-doc p").evaluate((element) => element.innerHTML)).toBe("Report body");
			await palette.waitFor({ state: "hidden" });
			await page.getByRole("button", { name: label, exact: true }).click();
			await palette.getByRole("button").nth(1).click();
			await palette.waitFor({ state: "hidden" });
			expect(await page.locator(".gx-ds-doc").evaluate((element) => element === document.activeElement)).toBe(true);
			expect(await page.locator(".gx-ds-doc p").evaluate((element) => element.innerHTML)).not.toBe("Report body");
			await page.reload();
			await page.locator(".gx-ds-doc p").waitFor();
		}
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
