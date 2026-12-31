import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("ignores legacy IME Enter in Add to dossier and restores selector focus after a failed write", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const gate = Promise.withResolvers<void>();
	let writes = 0;
	let fail = true;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "Alpha", body: "Body", source: "Person/p1", annotations: [] }] });
			if (path === "/gotham/api/v1/dossiers") return Response.json({ data: [{ id: "d1", title: "Case one", objects: [] }] });
			if (path === "/gotham/api/v1/dossiers/d1" && request.method === "GET") return Response.json({ id: "d1", title: "Case one", objects: [] });
			if (path === "/gotham/api/v1/dossiers/d1" && request.method === "PUT") {
				writes++;
				if (writes === 1) await gate.promise;
				if (fail) return new Response("{}", { status: 500 });
				return Response.json({ id: "d1", title: "Case one", objects: ["Person/p1"] });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const row = page.locator(".gx-br-result").first();
		await row.waitFor();
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to dossier" });
		const select = dialog.getByRole("combobox", { name: "Dossier", exact: true });
		await select.waitFor();
		await page.waitForFunction(() => document.activeElement?.tagName === "SELECT" && !!document.activeElement.closest("[role=dialog]"));
		await select.evaluate((element) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true })));
		await page.waitForTimeout(250);
		expect(writes).toBe(0);
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector(".bp6-dialog-footer .bp6-loading"));
		gate.resolve();
		await dialog.getByRole("alert").waitFor();
		await page.waitForTimeout(300);
		expect(await page.evaluate(() => `${document.activeElement?.tagName}/${document.activeElement?.getAttribute("aria-label")}`)).toBe("SELECT/Dossier");
		fail = false;
		await page.keyboard.press("Enter");
		await dialog.waitFor({ state: "detached" });
		expect(writes).toBe(2);
	} finally {
		gate.resolve();
		await browser.close();
		server.stop(true);
	}
});
