import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("contains a long Links group heading inside its card and keeps the full name", async () => {
	const plural = `Organizations-${"unbroken".repeat(60)}`;
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Sample", body: "Text", annotations: [{ id: "ann", start: 0, end: 4, text: "Text", links: [{ type: "organization", pk: "one", title: "Acme" }] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "organization", displayName: "Organization", pluralDisplayName: plural, primaryKey: "id", properties: {} }] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-group-head").waitFor();
		const baseline = await page.addStyleTag({ content: "html.bp6-dark body.bp6-dark .gx-br-group-head.bp6-button { max-width: none } html.bp6-dark body.bp6-dark .gx-br-group-head.bp6-button > .bp6-button-text { display: contents }" });
		const before = await page.locator(".gx-br-card").filter({ has: page.locator(".gx-br-group-head") }).evaluate((card) => ({ client: card.clientWidth, scroll: card.scrollWidth }));
		expect(before.scroll).toBeGreaterThan(before.client);
		await baseline.evaluate((style) => style.remove());
		for (const view of ["Overview", "Links"]) {
			if (view === "Links") await page.getByRole("tab", { name: /^Links/ }).click();
			const heading = page.locator(".gx-br-group-head");
			await heading.waitFor();
			const bounds = await heading.evaluate((element) => {
				const card = element.closest(".gx-br-card");
				const label = element.querySelector<HTMLElement>(".bp6-button-text");
				if (!card || !label) throw new Error("Missing card or label");
				return { cardWidth: card.clientWidth, cardScroll: card.scrollWidth, headRight: element.getBoundingClientRect().right, cardRight: card.getBoundingClientRect().right, height: element.getBoundingClientRect().height, labelWidth: label.clientWidth, labelScroll: label.scrollWidth };
			});
			expect(bounds.cardScroll).toBeLessThanOrEqual(bounds.cardWidth);
			expect(bounds.headRight).toBeLessThanOrEqual(bounds.cardRight);
			expect(bounds.height).toBeLessThanOrEqual(30);
			expect(bounds.labelScroll).toBeGreaterThan(bounds.labelWidth);
			expect((await heading.textContent())?.trim()).toBe(`${plural} (1)`);
			expect(await heading.getAttribute("title")).toBe(`${plural} (1)`);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
