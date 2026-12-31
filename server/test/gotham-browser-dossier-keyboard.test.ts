import { expect, test } from "bun:test";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
test("add to dossier opens on the destination, submits with Enter and returns focus to its result", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((o) => o.path.endsWith(".js"));
	const style = built.outputs.find((o) => o.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const writes: string[] = [];
	const server = Bun.serve({ port: 0, async fetch(r) {
		const p = new URL(r.url).pathname;
		if (p === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
		if (p === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
		if (p === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (p === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (p === "/gotham/api/v1/dossiers" ) return Response.json({ data: [{ id: "d1", title: "Case one", objects: [] }, { id: "d2", title: "Case two", objects: [] }] });
		if (p.startsWith("/gotham/api/v1/dossiers/")) { writes.push(`${r.method} ${p}`); return Response.json({ id: p.split("/").pop(), title: "Case", objects: [] }); }
		if (p === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Review", source: "Supplier/north", body: "North.", annotations: [] }, { id: "second", title: "Second", source: "Supplier/south", body: "South.", annotations: [] }] });
		if (p === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	}});
	const b = await chromium.launch();
	const page = await b.newPage({ viewport: { width: 1171, height: 600 } });
	await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
	await page.locator(".gx-br-result").first().waitFor();
	await page.locator(".gx-br-result").first().click({ button: "right" });
	await page.getByRole("menuitem", { name: "Add to dossier" }).click();
	await page.getByRole("combobox", { name: "Dossier" }).waitFor();
	await page.waitForFunction(() => document.activeElement?.tagName === "SELECT");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Enter");
	await page.getByRole("combobox", { name: "Dossier" }).waitFor({ state: "detached" });
	expect(writes).toEqual(["GET /gotham/api/v1/dossiers/d2", "PUT /gotham/api/v1/dossiers/d2"]);
	const second = page.locator(".gx-br-result").nth(1);
	const focusedTitle = () => page.evaluate(() => document.activeElement?.querySelector(".gx-br-result-title")?.textContent);
	for (const close of ["Escape", "Cancel", "Enter"]) {
		await second.focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		await page.waitForFunction(() => document.activeElement?.tagName === "SELECT");
		if (close === "Cancel") await page.getByRole("button", { name: "Cancel" }).click();
		else await page.keyboard.press(close);
		await page.getByRole("combobox", { name: "Dossier" }).waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.classList.contains("gx-br-result"));
		expect(await focusedTitle()).toBe("Second");
	}
	await b.close(); server.stop(true);
});
