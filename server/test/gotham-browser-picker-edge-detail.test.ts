import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps the unfocused annotation search field enclosed in forced colors", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const [js, css, blueprint, gotham] = await Promise.all([
		script.text(), style.text(),
		Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text(),
		Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
	]);
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Report", body: "Document text", annotations: [{ id: "ann", start: 0, end: 8, text: "Document", links: [] }] }] });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}${gotham}${css}</style></head><body class="bp6-dark"><div id="root"></div><script>${js}</script></body></html>`, { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator('.gx-br-list[aria-busy="false"]').waitFor();
		await page.locator(".gx-br-note").waitFor();
		await page.getByRole("button", { name: "Tag object", exact: true }).click();
		const input = page.getByRole("combobox", { name: "Search objects to link" });
		const cancel = page.getByRole("button", { name: "Cancel tagging" });
		await cancel.focus();
		expect(await cancel.evaluate((element) => document.activeElement === element)).toBe(true);
		const paint = () => input.evaluate((element) => {
			const style = getComputedStyle(element);
			const note = element.closest(".gx-br-note");
			if (!note) throw new Error("Missing annotation note");
			return { outline: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor, background: getComputedStyle(note).backgroundColor, shadow: style.boxShadow };
		});
		expect((await paint()).shadow).not.toBe("none");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const forced = await paint();
			expect(forced).toMatchObject({ outline: "solid", width: "1px", shadow: "none" });
			expect(forced.color).not.toBe(forced.background);
			const outlined = await input.boundingBox();
			const withoutOutline = await input.evaluate((element: HTMLInputElement) => {
				element.style.outline = "none";
				const { x, y, width, height } = element.getBoundingClientRect();
				element.style.removeProperty("outline");
				return { x, y, width, height };
			});
			expect(outlined).toEqual(withoutOutline);
		}
		await page.emulateMedia({ forcedColors: "none", colorScheme: "light" });
		expect((await paint()).width).toBe("0px");
		expect((await paint()).shadow).not.toBe("none");
		await cancel.click();
		expect(await input.count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
