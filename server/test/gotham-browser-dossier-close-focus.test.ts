import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("returns focus to the result row after Add to dossier closes", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents")
				return Response.json({
					data: [
						{ id: "a", title: "Alpha", body: "Body", source: "Person/p1", annotations: [] },
						{ id: "b", title: "Beta", body: "Body", source: "Person/p2", annotations: [] },
					],
				});
			if (path === "/gotham/api/v1/dossiers") return Response.json({ data: [{ id: "d1", title: "Case", objects: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const row = page.locator(".gx-br-result").nth(1);
		await row.waitFor();
		for (const dismiss of ["Escape", "cancel"] as const) {
			await row.focus();
			await page.keyboard.press("ContextMenu");
			const item = page.getByRole("menuitem", { name: "Add to dossier" });
			await item.waitFor();
			await page.waitForTimeout(350);
			await item.focus();
			await page.keyboard.press("Enter");
			const dialog = page.getByRole("dialog", { name: "Add to dossier" });
			await dialog.getByRole("combobox", { name: "Dossier", exact: true }).waitFor();
			await page.waitForFunction(() => document.activeElement?.tagName === "SELECT");
			if (dismiss === "Escape") await page.keyboard.press("Escape");
			else await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
			await dialog.waitFor({ state: "detached" });
			await page.waitForTimeout(400);
			expect(`${dismiss}:${await row.evaluate((element) => document.activeElement === element)}`).toBe(`${dismiss}:true`);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
