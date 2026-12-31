import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps a selected object open when the document library retry brings in its saved twin", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	let libraryFails = true;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") {
				if (libraryFails) return new Response("{}", { status: 500 });
				return Response.json({
					data: [
						{ id: "alpha", title: "Alpha", body: "Body", annotations: [] },
						{ id: "beta-saved", title: "Beta saved", body: "Notes", source: "Thing/t1", annotations: [] },
					],
				});
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "Thing", displayName: "Thing", primaryKey: "id", properties: { id: { dataType: { type: "string" } }, description: { dataType: { type: "string" } } } }] });
			if (path.includes("/objects/Thing")) return Response.json({ data: [{ __apiName: "Thing", __primaryKey: "t1", id: "t1", description: "Beta" }] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const object = page.locator(".gx-br-result").filter({ hasText: "Thing" }).first();
		await object.waitFor();
		await object.click();
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("t1");
		libraryFails = false;
		await page.getByRole("button", { name: "Retry" }).first().click();
		await page.locator(".gx-br-result").filter({ hasText: "Alpha" }).waitFor();
		await page.waitForTimeout(400);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Beta saved");
		expect(await page.locator(".gx-br-result[aria-pressed=true]").textContent()).toContain("Beta saved");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
