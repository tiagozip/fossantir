import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Browser } from "playwright";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
let browser: Browser;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const type = { apiName: "Supplier", displayName: "Supplier", primaryKey: "id", properties: {} };
	server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
		if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
		if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "document", title: "Supplier review", body: "North supplier report", source: "Supplier/north", annotations: [{ id: "note", start: 0, end: 5, text: "North", links: [] }] }] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [type] });
		if (path === "/api/v2/ontologies/fossantir/objects/Supplier/search") return Response.json({ data: [{ __apiName: "Supplier", __primaryKey: "north", name: "North supplier" }] });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	server?.stop(true);
});

for (const kind of ["bulk", "sort", "reader", "type", "result", "object"]) {
	test(`outlines the actual Browser ${kind} portal in both forced-color palettes`, async () => {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		try {
			await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
			await page.locator(".gx-br-objtitle").waitFor();
			if (kind === "bulk") await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
			if (kind === "sort") await page.locator(".gx-br-sortby").click();
			if (kind === "reader") await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions", exact: true }).click();
			if (kind === "type") await page.getByRole("button", { name: "Pick types" }).click();
			if (kind === "result") await page.locator(".gx-br-result").first().click({ button: "right" });
			if (kind === "object") {
				await page.getByRole("tab", { name: "Tags", exact: false }).click();
				await page.getByRole("button", { name: "Tag object", exact: true }).click();
				await page.getByRole("combobox", { name: "Search objects to link" }).fill("North");
				await page.locator(".gx-br-object-menu").getByRole("option").first().waitFor();
			}
			const content = page.locator(`.gx-br-${kind}-menu .bp6-popover-content`);
			await content.waitFor();
			for (const colorScheme of ["light", "dark"] as const) {
				await page.emulateMedia({ forcedColors: "active", colorScheme });
				expect(await content.evaluate((element) => {
					const probe = document.createElement("span");
					probe.style.color = "CanvasText";
					document.body.append(probe);
					const color = getComputedStyle(probe).color;
					probe.remove();
					const style = getComputedStyle(element);
					return [style.outlineStyle, style.outlineWidth, style.outlineColor === color];
				})).toEqual(["solid", "1px", true]);
			}
			await page.emulateMedia({ forcedColors: "none" });
			expect(await content.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
			await page.keyboard.press("Escape");
			await content.waitFor({ state: "hidden" });
		} finally {
			await page.close();
		}
	});
}
