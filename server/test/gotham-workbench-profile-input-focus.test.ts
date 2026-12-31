import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("profile title and requirement fields retain visible forced-color focus", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-profile-editor.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}`);
		await page.getByRole("button", { name: "Edit default", exact: true }).click();
		const dialog = page.getByRole("dialog");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			for (const label of ["Panel 1 title", "Requirement 1"]) {
				const input = dialog.getByLabel(label, { exact: true });
				await input.focus();
				const paint = await input.evaluate((node) => {
					const style = getComputedStyle(node);
					return { visible: node.matches(":focus-visible"), outline: style.outlineStyle, width: style.outlineWidth, edge: style.outlineColor, fill: style.backgroundColor, offset: style.outlineOffset };
				});
				expect(paint.visible).toBe(true);
				expect(paint.outline).toBe("solid");
				expect(paint.width).toBe("2px");
				expect(paint.edge).not.toBe(paint.fill);
				expect(paint.offset).toBe("-2px");
			}
		}
		await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });
		const input = dialog.getByLabel("Panel 1 title", { exact: true });
		await input.focus();
		expect(await input.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("none");
	} finally {
		await browser.close();
		await server.stop(true);
	}
});
