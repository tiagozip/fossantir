import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("contains long linked object chips in annotation cards and keeps their full title", async () => {
	const title = `Object-${"unbroken".repeat(80)}`;
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Sample", body: "Text", annotations: [{ id: "ann", start: 0, end: 4, text: "Text", links: [{ type: "entity", pk: "one", title }] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const chip = page.locator(".gx-br-tags .bp6-tag").first();
		await chip.waitFor();
		const bounds = await chip.evaluate((element) => {
			const note = element.closest(".gx-br-note");
			const label = element.querySelector<HTMLElement>(".bp6-text-overflow-ellipsis");
			const remove = element.querySelector<HTMLElement>(".bp6-tag-remove");
			if (!note || !label || !remove) throw new Error("Missing chip parts");
			return { noteWidth: note.clientWidth, noteScroll: note.scrollWidth, chipRight: element.getBoundingClientRect().right, noteRight: note.getBoundingClientRect().right, labelWidth: label.clientWidth, labelScroll: label.scrollWidth, removeRight: remove.getBoundingClientRect().right };
		});
		expect(bounds.noteScroll).toBeLessThanOrEqual(bounds.noteWidth);
		expect(bounds.chipRight).toBeLessThanOrEqual(bounds.noteRight);
		expect(bounds.removeRight).toBeLessThanOrEqual(bounds.noteRight);
		expect(bounds.labelScroll).toBeGreaterThan(bounds.labelWidth);
		expect(await chip.locator(".bp6-text-overflow-ellipsis").getAttribute("title")).toBe(title);
		expect(await chip.locator(".bp6-text-overflow-ellipsis").textContent()).toBe(title);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
