import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("a failed delete returns focus to Delete document so Enter retries it", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const document = { id: "a", title: "First", body: "Body", annotations: [] };
	const gate = Promise.withResolvers<void>();
	let deletes = 0;
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [document] });
			if (path.startsWith("/gotham/api/v1/documents/") && request.method === "DELETE") {
				deletes++;
				if (deletes > 1) return new Response(null, { status: 204 });
				await gate.promise;
				return new Response("Unavailable", { status: 503 });
			}
			if (path.startsWith("/gotham/api/v1/documents/")) return Response.json(document);
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		await page.locator(".browser-reader-actions").click();
		await page.getByRole("menuitem", { name: "Delete document", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Delete document" });
		await dialog.waitFor();
		const confirm = dialog.getByRole("button", { name: "Delete document", exact: true });
		await confirm.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector(".gx-br-delete-dialog .bp6-intent-danger")?.classList.contains("bp6-loading"));
		gate.resolve();
		await dialog.getByRole("alert").waitFor();
		await page.waitForFunction(() => document.activeElement?.classList.contains("bp6-intent-danger") && !!document.activeElement.closest(".gx-br-delete-dialog"));
		await page.keyboard.press("Enter");
		await dialog.waitFor({ state: "hidden" });
		expect(deletes).toBe(2);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
