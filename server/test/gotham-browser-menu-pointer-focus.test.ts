import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("a mouse right-click leaves the result menu unfocused, Shift+F10 focuses its first command", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "alpha", title: "Supplier review", body: "North delivered.", annotations: [] }] });
			if (path.startsWith("/api/v2/ontologies/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 600 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const result = page.getByRole("button", { name: /Supplier review Document/ });
		await result.waitFor();
		await result.click({ button: "right" });
		const menu = page.getByRole("menu").filter({ has: page.getByRole("menuitem", { name: "Open in new tab" }) });
		await menu.waitFor();
		await page.waitForTimeout(100);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("role"))).not.toBe("menuitem");
		await page.keyboard.press("Escape");
		await result.focus();
		await page.keyboard.press("Shift+F10");
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Open in new tab");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
