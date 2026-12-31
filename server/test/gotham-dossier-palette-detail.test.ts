import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([1165, 320, 240, 200])("color palettes expose every swatch at %ipx", async (width) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const server = Bun.serve({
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
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
			await page.setViewportSize({ width, height: 701 });
			await page.goto(`${server.url}workspace/dossier?dossier=report`);
			for (const label of ["Text color", "Highlight color"]) {
				const trigger = page.getByRole("button", { name: label, exact: true });
				if (label === "Text color") {
					expect(await trigger.locator("svg").getAttribute("width")).toBe("14");
					expect(await trigger.locator("svg rect").getAttribute("y")).toBe("13");
					expect(await trigger.locator("svg rect").getAttribute("height")).toBe("2");
				}
				await trigger.focus();
				await page.keyboard.press("Tab");
				await page.keyboard.press("Shift+Tab");
				expect(await trigger.evaluate((element) => element.matches(":focus-visible") && getComputedStyle(element).outlineColor)).toBe("rgb(45, 114, 210)");
				await trigger.click();
				const palette = page.getByRole("group", { name: label, exact: true });
				await palette.waitFor();
				const bounds = await palette.evaluate((element) => {
					const container = element.getBoundingClientRect();
					return { left: container.left, right: container.right, buttons: [...element.querySelectorAll("button")].map((button) => { const box = button.getBoundingClientRect(); return { left: box.left, right: box.right, width: box.width }; }) };
				});
				expect(bounds.left).toBeGreaterThanOrEqual(0);
				expect(bounds.right).toBeLessThanOrEqual(width);
				expect(bounds.buttons).toHaveLength(6);
				const first = palette.getByRole("button").first();
				await first.focus();
				await page.keyboard.press("Tab");
				await page.keyboard.press("Shift+Tab");
				expect(await first.evaluate((element) => element.matches(":focus-visible") && getComputedStyle(element).outlineColor)).toBe("rgb(45, 114, 210)");
				for (const button of bounds.buttons) {
					expect(button.left).toBeGreaterThanOrEqual(bounds.left);
					expect(button.right).toBeLessThanOrEqual(bounds.right);
					expect(button.width).toBe(28);
				}
				await page.keyboard.press("Escape");
				await palette.waitFor({ state: "hidden" });
			}
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
