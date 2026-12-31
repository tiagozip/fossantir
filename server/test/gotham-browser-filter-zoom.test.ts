import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("compact filter controls keep their text unclipped when page zoom increases", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const own = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !own) throw new Error("Missing Browser fixture assets");
	const css = [
		await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text(),
		await Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
		await own.text(),
	].join("\n");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Sample", body: "Text", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 }, deviceScaleFactor: 2 });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.getByLabel("Keyword match mode").waitFor();
		await page.getByRole("textbox", { name: "Keyword", exact: true }).fill("A long keyword query");
		await page.getByLabel("Pick types").click();
		await page.getByRole("menuitemcheckbox", { name: "Document" }).click();
		await page.mouse.click(1000, 500);
		await page.evaluate(() => {
			document.documentElement.style.zoom = "2";
		});
		const metrics = await page.evaluate(() =>
			[
				document.querySelector(".gx-br-match select"),
				document.querySelector(".gx-br-filters > .bp6-input-group .bp6-input"),
				document.querySelector(".gx-br-filters .bp6-tag"),
				document.querySelector(".gx-br-search"),
			].map((el) => {
				if (!(el instanceof HTMLElement)) throw new Error("Missing filter control");
				const style = getComputedStyle(el);
				const rect = el.getBoundingClientRect();
				return { height: el.clientHeight, lineHeight: Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize), visible: rect.width > 0 && rect.height > 0 };
			}),
		);
		for (const metric of metrics) {
			expect(metric.visible).toBe(true);
			expect(metric.height).toBeGreaterThanOrEqual(metric.lineHeight);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
