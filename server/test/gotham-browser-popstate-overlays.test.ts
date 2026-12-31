import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("dismisses open Browser popovers and dialogs when browser history navigates", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") {
				return Response.json({
					data: [
						{ id: "a", title: "Alpha", body: "Alpha body", source: "Person/p1", annotations: [{ id: "n1", start: 0, end: 5, text: "Alpha", links: [] }] },
						{ id: "b", title: "Beta", body: "Beta body", source: "Person/p2", annotations: [] },
					],
				});
			}
			if (path === "/gotham/api/v1/documents/a") return Response.json({ id: "a", title: "Alpha", body: "Alpha body", source: "Person/p1", annotations: [{ id: "n1", start: 0, end: 5, text: "Alpha", links: [] }] });
			if (path === "/gotham/api/v1/documents/b") return Response.json({ id: "b", title: "Beta", body: "Beta body", source: "Person/p2", annotations: [] });
			if (path === "/gotham/api/v1/lists") return Response.json({ data: [{ id: "l1", title: "Watchlist", members: [] }] });
			if (path === "/gotham/api/v1/dossiers") return Response.json({ data: [{ id: "d1", title: "Case", objects: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser?document=a`);
		await page.locator(".gx-br-result").first().waitFor();
		const navigateBack = () => page.evaluate(() => {
			history.pushState(null, "", "/workspace/browser?document=b");
			dispatchEvent(new PopStateEvent("popstate"));
		});

		await page.getByRole("button", { name: "New document" }).first().click();
		const newDialog = page.getByRole("dialog", { name: "New document" });
		await newDialog.waitFor();
		await navigateBack();
		await newDialog.waitFor({ state: "detached" });

		await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Add all objects to new list" }).click();
		const listDialog = page.getByRole("dialog", { name: "New list" });
		await listDialog.waitFor();
		await navigateBack();
		await listDialog.waitFor({ state: "detached" });

		await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions" }).click();
		await page.getByRole("menuitem", { name: "Delete document" }).click();
		const deleteDialog = page.getByRole("dialog", { name: "Delete document" });
		await deleteDialog.waitFor();
		await navigateBack();
		await deleteDialog.waitFor({ state: "detached" });

		await page.locator(".gx-br-result").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		const dossierDialog = page.getByRole("dialog", { name: "Add to dossier" });
		await dossierDialog.waitFor();
		await navigateBack();
		await dossierDialog.waitFor({ state: "detached" });

		await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
		const bulkMenu = page.locator(".gx-br-bulk-menu .bp6-menu");
		await bulkMenu.waitFor();
		await navigateBack();
		await bulkMenu.waitFor({ state: "hidden" });
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Beta");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
