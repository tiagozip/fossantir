import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps Browser dialog edges visible in forced colors", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const own = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !own) throw new Error("Missing Browser fixture assets");
	const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
	const shell = await Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text();
	const css = core + shell + (await own.text());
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
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const newDocument = page.getByRole("button", { name: "New document", exact: true }).first();
		await newDocument.waitFor();
		const edge = () => page.locator(".bp6-dialog.gx-br-new-dialog").evaluate((el) => ({ style: getComputedStyle(el).outlineStyle, width: getComputedStyle(el).outlineWidth, box: el.offsetWidth }));
		await newDocument.click();
		await page.locator(".bp6-dialog.gx-br-new-dialog").waitFor();
		const normal = await edge();
		expect(normal.style).toBe("none");
		await page.keyboard.press("Escape");
		await page.locator(".bp6-dialog.gx-br-new-dialog").waitFor({ state: "detached" });
		await page.emulateMedia({ forcedColors: "active" });
		await newDocument.click();
		await page.locator(".bp6-dialog.gx-br-new-dialog").waitFor();
		const forced = await edge();
		expect(forced).toEqual({ style: "solid", width: "1px", box: normal.box });
		await page.keyboard.press("Escape");
		await page.locator(".bp6-dialog.gx-br-new-dialog").waitFor({ state: "detached" });
		const trigger = page.locator(".browser-reader-actions");
		await trigger.focus();
		await page.keyboard.press("Enter");
		const item = page.getByRole("menuitem", { name: "Delete document" });
		await item.waitFor();
		await page.waitForTimeout(350);
		await item.focus();
		await page.keyboard.press("Enter");
		const del = page.locator(".bp6-dialog.gx-br-delete-dialog");
		await del.waitFor();
		expect(await del.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
