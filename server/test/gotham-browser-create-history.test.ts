import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test.each([200, 503])("keeps the destination reader after a late create response (%i)", async (status) => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const gate = Promise.withResolvers<void>();
	const documents = [{ id: "a", title: "Alpha", body: "First", annotations: [] }, { id: "b", title: "Beta", body: "Second", annotations: [] }];
	let posts = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents" && request.method === "POST") {
				posts++;
				const body = await request.json() as Record<string, unknown>;
				await gate.promise;
				if (status !== 200) return Response.json({}, { status });
				return Response.json({ id: "created", ...body, updatedAt: "2026-12-05T00:00:00.000Z" });
			}
			if (path === "/gotham/api/v1/documents") return Response.json({ data: documents });
			const item = documents.find((item) => path === `/gotham/api/v1/documents/${item.id}`);
			if (item) return Response.json(item);
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser?document=a`);
		await page.locator(".gx-br-objtitle", { hasText: "Alpha" }).waitFor();
		await page.getByRole("button", { name: "New document", exact: true }).first().click();
		const dialog = page.getByRole("dialog", { name: "New document" });
		const title = dialog.getByRole("textbox", { name: "Title" });
		await title.fill("Created later");
		await dialog.getByRole("textbox", { name: "Document text" }).fill("Draft passage");
		const response = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/documents"));
		await dialog.getByRole("button", { name: "Create", exact: true }).click();
		await page.evaluate(() => {
			history.pushState(null, "", "?document=b");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.locator(".gx-br-objtitle", { hasText: "Beta" }).waitFor();
		gate.resolve();
		expect((await response).status()).toBe(status);
		const created = page.locator(".gx-br-result", { hasText: "Created later" });
		if (status === 200) await created.waitFor();
		await dialog.waitFor({ state: "detached" });
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Beta");
		expect(new URL(page.url()).searchParams.get("document")).toBe("b");
		expect(posts).toBe(1);
		if (status !== 200) {
			expect(await created.count()).toBe(0);
			await page.getByRole("button", { name: "New document", exact: true }).first().click();
			expect(await title.inputValue()).toBe("Created later");
			expect(await dialog.getByRole("textbox", { name: "Document text" }).inputValue()).toBe("Draft passage");
			expect(await dialog.getByRole("alert").count()).toBe(0);
		}
	} finally {
		gate.resolve();
		await browser.close();
		server.stop(true);
	}
});
