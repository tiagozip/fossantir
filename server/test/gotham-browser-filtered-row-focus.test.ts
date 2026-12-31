import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps focus in Browser when a late type reclassification removes the focused row", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const gate = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents")
				return Response.json({
					data: [
						{ id: "alpha", title: "Alpha", body: "Body", annotations: [] },
						{ id: "beta", title: "Beta", body: "Body", source: "Thing/t1", annotations: [] },
						{ id: "gamma", title: "Gamma", body: "Body", source: "Thing/t2", annotations: [] },
					],
				});
			if (path === "/api/v2/ontologies/fossantir/objectTypes") {
				await gate.promise;
				return Response.json({ data: [{ apiName: "Thing", displayName: "Thing", primaryKey: "id", properties: {} }] });
			}
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").nth(2).waitFor();
		const input = page.locator(".gx-br-filters .bp6-tag-input input");
		await input.fill("Object");
		await page.keyboard.press("Enter");
		await page.getByRole("button", { name: "Search", exact: true }).click();
		await page.locator(".gx-br-result").filter({ hasText: "Beta" }).focus();
		gate.resolve();
		await page.getByRole("heading", { name: "No matching documents" }).waitFor();
		await page.waitForTimeout(300);
		const where = await page.evaluate(() => `${document.activeElement?.tagName}/${document.activeElement?.textContent}`);
		expect(where).toBe("BUTTON/Clear filters");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
