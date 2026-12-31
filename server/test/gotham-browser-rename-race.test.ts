import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("preserves an acknowledged shell rename when an older save response arrives", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-rename-race.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const gate = Promise.withResolvers<void>();
	const bodies: Record<string, unknown>[] = [];
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "alpha", title: "Original review", body: "North delivered.", annotations: [{ id: "n1", start: 0, end: 5, text: "North", links: [] }] }] });
			if (path === "/gotham/api/v1/documents/alpha" && request.method === "PUT") {
				const body = await request.json() as Record<string, unknown>;
				bodies.push(body);
				const first = bodies.length === 1;
				if (first) await gate.promise;
				return Response.json({ id: "alpha", title: first ? "Original review" : "Renamed review", body: "North delivered.", updatedAt: "2026-12-05T00:00:00.000Z", ...body });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.getByRole("button", { name: "Delete annotation" }).click();
		await page.getByText("Saving changes", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Acknowledge rename" }).click();
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Renamed review");
		gate.resolve();
		await page.getByText("Saving changes", { exact: true }).waitFor({ state: "hidden" });
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Renamed review");
		expect(await page.locator(".gx-br-result-title").first().textContent()).toBe("Renamed review");
		await page.getByRole("button", { name: "Actions", exact: true }).last().click();
		const saved = page.waitForResponse((response) => response.url().endsWith("/documents/alpha") && response.request().method() === "PUT");
		await page.getByRole("menuitem", { name: "Save", exact: true }).click();
		expect((await saved).ok()).toBe(true);
		await page.getByText("Saving changes", { exact: true }).waitFor({ state: "hidden" });
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Renamed review");
		expect(bodies).toHaveLength(2);
		expect("title" in bodies[0]).toBe(false);
		expect("title" in bodies[1]).toBe(false);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
