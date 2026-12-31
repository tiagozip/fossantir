import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("contains long ontology type labels in results and reader headers", async () => {
	const type = `Ontology${"Unbroken".repeat(40)}`;
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "document", title: "Report", body: "Document text", source: "long/1", annotations: [{ id: "ann", start: 0, end: 8, text: "Document", links: [] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "long", displayName: type, pluralDisplayName: `${type}s`, primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } }] });
			if (path.startsWith("/api/v2/ontologies/fossantir/objects/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const sub = page.locator(".gx-br-result-sub");
		const reader = page.locator(".gx-br-objtype");
		await sub.getByText(type, { exact: false }).waitFor();
		const bounds = await page.evaluate(() => {
			const row = document.querySelector<HTMLElement>(".gx-br-result");
			const result = document.querySelector<HTMLElement>(".gx-br-result-sub");
			const header = document.querySelector<HTMLElement>(".gx-br-objhead");
			const type = document.querySelector<HTMLElement>(".gx-br-objtype");
			const actions = document.querySelector<HTMLElement>(".browser-reader-actions");
			if (!row || !result || !header || !type || !actions) throw new Error("Missing Browser type parts");
			return { rowWidth: row.clientWidth, rowScroll: row.scrollWidth, resultWidth: result.clientWidth, resultScroll: result.scrollWidth, headerWidth: header.clientWidth, headerScroll: header.scrollWidth, typeRight: type.getBoundingClientRect().right, actionLeft: actions.getBoundingClientRect().left, typeWidth: type.clientWidth, typeScroll: type.scrollWidth };
		});
		expect(bounds.rowScroll).toBeLessThanOrEqual(bounds.rowWidth);
		expect(bounds.resultScroll).toBeGreaterThan(bounds.resultWidth);
		expect(bounds.headerScroll).toBeLessThanOrEqual(bounds.headerWidth);
		expect(bounds.typeScroll).toBeGreaterThan(bounds.typeWidth);
		expect(bounds.typeRight).toBeLessThanOrEqual(bounds.actionLeft);
		expect(await sub.getAttribute("title")).toBe(`${type} • 1 tag`);
		expect(await reader.getAttribute("title")).toBe(type);
		expect(await reader.textContent()).toBe(type);
		for (const width of [1171, 320]) {
			await page.setViewportSize({ width, height: 615 });
			await page.getByLabel("Pick types").click();
			const item = page.getByRole("menuitemcheckbox", { name: type, exact: true });
			await item.waitFor();
			await page.locator(".gx-br-type-menu").evaluate(async (element) => {
				await Promise.allSettled(element.getAnimations({ subtree: true }).map((animation) => animation.finished));
			});
			const menuBounds = await item.evaluate((element) => {
				const menu = element.closest<HTMLElement>(".bp6-menu");
				const label = element.querySelector<HTMLElement>(".bp6-fill");
				if (!menu || !label) throw new Error("Missing type menu content");
				return { width: menu.getBoundingClientRect().width, scroll: menu.scrollWidth, client: menu.clientWidth, labelScroll: label.scrollWidth, labelClient: label.clientWidth, title: label.title, ellipsis: getComputedStyle(label).textOverflow };
			});
			expect(menuBounds.width).toBeLessThanOrEqual(Math.min(320, width - 16));
			expect(menuBounds.scroll).toBeLessThanOrEqual(menuBounds.client);
			expect(menuBounds.labelScroll).toBeGreaterThan(menuBounds.labelClient);
			expect(menuBounds.ellipsis).toBe("ellipsis");
			expect(menuBounds.title).toBe(type);
			await item.click();
			const selected = await item.getAttribute("aria-checked");
			expect(selected).toBe(width === 1171 ? "true" : "false");
			await page.keyboard.press("Escape");
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
