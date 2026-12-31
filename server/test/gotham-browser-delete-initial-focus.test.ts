import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("opens the delete confirmation with Cancel focused so Enter cannot delete by accident", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	let deletes = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Alpha", body: "Body", annotations: [] }] });
			if (path === "/gotham/api/v1/documents/doc" && request.method === "DELETE") {
				deletes++;
				return new Response(null, { status: 204 });
			}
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
		await trigger.focus();
		await page.keyboard.press("Enter");
		const item = page.getByRole("menuitem", { name: "Delete document" });
		await item.waitFor();
		await page.waitForTimeout(350);
		await item.focus();
		await page.keyboard.press("Enter");
		const dialog = page.getByRole("dialog", { name: "Delete document" });
		await dialog.waitFor();
		const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Cancel");
		expect(await cancel.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.keyboard.press("Enter");
		await dialog.waitFor({ state: "detached" });
		expect(deletes).toBe(0);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Alpha");
		expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
