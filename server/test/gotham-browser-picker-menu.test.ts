import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("contains long object and type names in the annotation picker menu", async () => {
	const name = `Object-${"unbroken".repeat(60)}`;
	const type = `Type-${"unbroken".repeat(40)}`;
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
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "document", title: "Report", body: "Document text", annotations: [{ id: "ann", start: 0, end: 8, text: "Document", links: [] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "long", displayName: type, pluralDisplayName: `${type}s`, primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } }] });
			if (path === "/api/v2/ontologies/fossantir/objects/long/search") return Response.json({ data: [{ __apiName: "long", __primaryKey: "1", name }] });
			if (path.startsWith("/api/v2/ontologies/fossantir/objects/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		for (const width of [1171, 320]) {
			await page.setViewportSize({ width, height: 615 });
			await page.getByRole("button", { name: "Tag object" }).click();
			await page.getByRole("combobox", { name: "Search objects to link" }).fill("ob");
			const option = page.getByRole("listbox").getByRole("option");
			await option.waitFor();
			await page.locator(".gx-search-menu").evaluate(async (element) => {
				await Promise.allSettled(element.getAnimations({ subtree: true }).map((animation) => animation.finished));
			});
			const bounds = await option.evaluate((element) => {
				const menu = element.closest<HTMLElement>(".gx-search-menu");
				const text = element.querySelector<HTMLElement>(".bp6-fill");
				const label = element.querySelector<HTMLElement>(".bp6-menu-item-label");
				if (!menu || !text || !label) throw new Error("Missing picker option parts");
				const box = menu.getBoundingClientRect();
				return { right: box.right, left: box.left, scroll: menu.scrollWidth, client: menu.clientWidth, textScroll: text.scrollWidth, textClient: text.clientWidth, labelScroll: label.scrollWidth, labelClient: label.clientWidth, textTitle: text.title, labelTitle: label.querySelector<HTMLElement>("[title]")?.title, width: innerWidth };
			});
			expect(bounds.left).toBeGreaterThanOrEqual(0);
			expect(bounds.right).toBeLessThanOrEqual(bounds.width);
			expect(bounds.scroll).toBeLessThanOrEqual(bounds.client);
			expect(bounds.textScroll).toBeGreaterThan(bounds.textClient);
			expect(bounds.textTitle).toBe(name);
			expect(bounds.labelTitle).toBe(type);
			await page.keyboard.press("Escape");
			await page.getByRole("button", { name: "Cancel tagging" }).click();
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
