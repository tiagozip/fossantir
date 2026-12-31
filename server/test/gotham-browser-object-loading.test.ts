import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("announces object source loading after the saved library is empty", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") { await release.promise; return Response.json({ data: [] }); }
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`, { waitUntil: "domcontentloaded" });
		const pending = page.getByRole("status", { name: "Loading object documents" });
		await pending.waitFor();
		expect(await page.getByRole("heading", { name: "No documents", exact: true }).count()).toBe(0);
		release.resolve();
		await page.getByRole("heading", { name: "No documents", exact: true }).waitFor();
		expect(await pending.count()).toBe(0);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
