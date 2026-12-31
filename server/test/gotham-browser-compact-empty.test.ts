import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const fixture = async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const css = [
		new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url),
		new URL("../../web/gotham/gotham.css", import.meta.url),
		new URL("../../web/gotham/browser.css", import.meta.url),
		new URL("../../web/gotham/browser-states.css", import.meta.url),
	];
	const sheets = await Promise.all(css.map((url) => Bun.file(url.pathname).text()));
	return { script, sheet: sheets.join("\n") };
};

test("keeps the requested-document failure alert and Retry reachable in a compact viewport", async () => {
	const { script, sheet } = await fixture();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(sheet, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [] });
			if (path === "/gotham/api/v1/documents/gone") return Response.json({}, { status: 503 });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response(
				'<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>',
				{ headers: { "content-type": "text/html" } },
			);
		},
	});
	const browser = await chromium.launch();
	try {
		const tab = await browser.newPage({ viewport: { width: 320, height: 200 } });
		await tab.goto(`http://127.0.0.1:${server.port}/workspace/browser?document=gone`);
		const alert = tab.locator(".gx-br-view [role=alert]");
		await alert.waitFor();
		const retry = alert.getByRole("button", { name: "Retry" });
		const measure = () =>
			tab.evaluate(() => {
				const view = document.querySelector<HTMLElement>(".gx-br-view");
				const button = view?.querySelector("button");
				if (!view || !button) throw new Error("Missing reader view or Retry button");
				return { scrolls: getComputedStyle(view).overflowY === "auto", overflowsViewport: view.scrollHeight > innerHeight, below: button.getBoundingClientRect().bottom > view.getBoundingClientRect().bottom + 0.5 };
			});
		const before = await measure();
		expect(before.scrolls).toBe(true);
		expect(before.below).toBe(false);
		await retry.scrollIntoViewIfNeeded();
		expect(await retry.isVisible()).toBe(true);
		if (before.overflowsViewport) expect(before.scrolls).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
