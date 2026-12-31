import { expect, test } from "bun:test";

const { chromium } = await import("playwright");

test("ctrl, cmd and middle click on a result open it in a new tab without changing the reader", async () => {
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
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "alpha", title: "Alpha", body: "First.", annotations: [] }, { id: "beta", title: "Beta", body: "Second.", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 600 } });
		await page.addInitScript(() => {
			const opened: string[] = [];
			(window as unknown as { __opened: string[] }).__opened = opened;
			window.open = ((url?: string | URL) => {
				opened.push(String(url));
				return null;
			}) as typeof window.open;
		});
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const alpha = page.locator(".gx-br-result", { hasText: "Alpha" });
		const beta = page.locator(".gx-br-result", { hasText: "Beta" });
		await beta.waitFor();
		const title = () => page.locator(".gx-br-objtitle").textContent();
		const opened = () => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
		expect(await title()).toBe("Alpha");
		await beta.click({ modifiers: ["Control"] });
		expect(await opened()).toEqual(["/workspace/browser?document=beta"]);
		expect(await title()).toBe("Alpha");
		await beta.click({ modifiers: ["Meta"] });
		expect((await opened()).length).toBe(2);
		expect(await title()).toBe("Alpha");
		await beta.click({ button: "middle" });
		expect(await opened()).toEqual(Array(3).fill("/workspace/browser?document=beta"));
		expect(await title()).toBe("Alpha");
		await beta.click();
		expect(await title()).toBe("Beta");
		expect((await opened()).length).toBe(3);
		await alpha.click();
		expect(await title()).toBe("Alpha");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
