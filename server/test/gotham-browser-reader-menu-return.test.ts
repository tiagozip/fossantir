import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("returns focus to reader Actions after activating a menu item", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "Alpha", body: "Body", annotations: [] }] });
			if (path.startsWith("/gotham/api/v1/documents/")) return Response.json({ id: "a", title: "Alpha", body: "Body", annotations: [], ...(await request.json().catch(() => ({}))) });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const trigger = page.locator(".browser-reader-actions");
		await trigger.waitFor();
		for (const name of ["Save", "Copy link"]) {
			await trigger.focus();
			await page.keyboard.press("Enter");
			const item = page.getByRole("menuitem", { name });
			if (!(await item.count())) {
				await page.keyboard.press("Escape");
				continue;
			}
			await item.waitFor();
			await page.waitForTimeout(350);
			await item.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => !document.querySelector(".gx-br-reader-menu"));
			await page.waitForTimeout(500);
			expect(`${name}:${await trigger.evaluate((element) => document.activeElement === element)}`).toBe(`${name}:true`);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
