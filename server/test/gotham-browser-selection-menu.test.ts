import { expect, test } from "bun:test";

const { chromium } = await import("playwright");

test("right-clicking a selected passage offers Tag selection and tags it", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const puts: { annotations: { text: string; start: number; end: number }[] }[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/gotham/api/v1/documents/alpha" && request.method === "PUT") {
				puts.push(await request.json());
				return Response.json({ id: "alpha", title: "Alpha", ...(puts.at(-1) as object), updatedAt: new Date().toISOString() });
			}
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "alpha", title: "Alpha", body: "North delivered on time.", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 600 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const body = page.locator(".gx-br-body > span").last();
		await body.waitFor();
		await body.click({ button: "right" });
		expect(await page.getByRole("menuitem", { name: /Tag selection/ }).count()).toBe(0);
		await page.keyboard.press("Escape");
		const bounds = await body.evaluate((span) => {
			const r = document.createRange();
			if (!span.firstChild) throw new Error("Missing passage");
			r.setStart(span.firstChild, 0);
			r.setEnd(span.firstChild, 5);
			const box = r.getBoundingClientRect();
			return { left: box.left, right: box.right, y: box.top + box.height / 2 };
		});
		const selectPassage = async () => {
			await page.mouse.move(bounds.left, bounds.y);
			await page.mouse.down();
			await page.mouse.move(bounds.right, bounds.y, { steps: 4 });
			await page.mouse.up();
		};
		const item = page.getByRole("menuitem", { name: /Tag selection/ });
		await selectPassage();
		expect(await page.evaluate(() => getSelection()?.toString())).toBe("North");
		for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
			await body.evaluate((node, init) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init })), init);
			expect(await page.evaluate(() => getSelection()?.toString())).toBe("North");
		}
		await body.evaluate((node) => {
			const event = new KeyboardEvent("keydown", { key: "t", bubbles: true, cancelable: true });
			event.preventDefault();
			node.dispatchEvent(event);
		});
		expect(await page.evaluate(() => getSelection()?.toString())).toBe("North");
		await page.mouse.click(bounds.right + 20, bounds.y, { button: "right" });
		expect(await item.count()).toBe(0);
		await page.keyboard.press("Escape");
		await selectPassage();
		await page.keyboard.press("Escape");
		expect(await page.evaluate(() => getSelection()?.toString())).toBe("");
		await selectPassage();
		await page.mouse.click(bounds.left + 10, bounds.y, { button: "right" });
		await item.waitFor();
		await item.click();
		await page.getByRole("link", { name: "North", exact: true }).waitFor();
		expect(puts.length).toBe(1);
		expect(puts[0].annotations.map((a) => [a.text, a.start, a.end])).toEqual([["North", 0, 5]]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
