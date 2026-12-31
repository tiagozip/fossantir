import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
if (!built.success) throw new Error(built.logs.map(String).join("\n"));
const script = built.outputs.find((output) => output.path.endsWith(".js"));
const style = built.outputs.find((output) => output.path.endsWith(".css"));
if (!script || !style) throw new Error("Missing Browser assets");

test.each(["list", "dossier"] as const)("keeps a newer %s dialog open when a history-dismissed save finishes", async (kind) => {
	const releaseList = Promise.withResolvers<void>();
	const releaseDossier = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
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
			if (path === "/gotham/api/v1/lists" && request.method === "POST") {
				await releaseList.promise;
				return Response.json({ id: "l2", title: "Saved", members: [] });
			}
			if (path === "/gotham/api/v1/lists") return Response.json({ data: [{ id: "l1", title: "Watchlist", members: [] }] });
			if (path === "/gotham/api/v1/dossiers/d1" && request.method === "GET") return Response.json({ id: "d1", title: "Case", objects: [] });
			if (path === "/gotham/api/v1/dossiers/d1" && request.method === "PUT") {
				await releaseDossier.promise;
				return Response.json({ id: "d1", title: "Case", objects: ["Person/p1"] });
			}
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

		if (kind === "list") {
		await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Add all objects to new list" }).click();
		const heldList = page.getByRole("dialog", { name: "New list" });
		await heldList.getByRole("textbox", { name: "List name" }).fill("Pending list");
		await heldList.getByRole("button", { name: "Create list" }).click();
		await heldList.locator(".bp6-dialog-footer .bp6-loading").waitFor();
		await navigateBack();
		await heldList.waitFor({ state: "detached" });
		await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Remove from list" }).click();
		const removeDialog = page.getByRole("dialog", { name: "Remove from list" });
		const select = removeDialog.getByRole("combobox", { name: "List" });
		await select.waitFor();
		await select.focus();
		const listWrite = page.waitForResponse((response) => response.url().endsWith("/gotham/api/v1/lists") && response.request().method() === "POST");
		releaseList.resolve();
		await (await listWrite).finished();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await removeDialog.count()).toBe(1);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("List");

		} else {
		await page.locator(".gx-br-result").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		const heldDossier = page.getByRole("dialog", { name: "Add to dossier" });
		await heldDossier.getByRole("button", { name: "Add", exact: true }).click();
		await heldDossier.locator(".bp6-dialog-footer .bp6-loading").waitFor();
		await navigateBack();
		await heldDossier.waitFor({ state: "detached" });
		await page.locator(".gx-br-result").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		const reopenedDossier = page.getByRole("dialog", { name: "Add to dossier" });
		const dossierSelect = reopenedDossier.getByRole("combobox", { name: "Dossier" });
		await dossierSelect.waitFor();
		await dossierSelect.focus();
		const dossierWrite = page.waitForResponse((response) => response.url().endsWith("/gotham/api/v1/dossiers/d1") && response.request().method() === "PUT");
		releaseDossier.resolve();
		await (await dossierWrite).finished();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await reopenedDossier.count()).toBe(1);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Dossier");
		}
	} finally {
		releaseList.resolve();
		releaseDossier.resolve();
		await browser.close();
		server.stop(true);
	}
});
