import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps the type picker open and focused for composing keys", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Alpha", body: "Body", annotations: [] }, { id: "obj", title: "Bravo", source: "Person/one", body: "Text", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const trigger = page.getByRole("button", { name: "Pick types" });
		await trigger.click();
		const documentType = page.getByRole("menuitemcheckbox", { name: "Document", exact: true });
		await documentType.waitFor();
		await documentType.focus();
		for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
			for (const key of ["Escape", "Tab", "ArrowDown"]) {
				const unhandled = await documentType.evaluate((item, data) => item.dispatchEvent(new KeyboardEvent("keydown", { ...data.init, key: data.key, bubbles: true, cancelable: true })), { init, key });
				expect(unhandled).toBe(true);
				expect(await documentType.isVisible()).toBe(true);
				expect(await documentType.evaluate((item) => document.activeElement === item)).toBe(true);
			}
		}
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitemcheckbox", { name: "Object", exact: true }).evaluate((item) => document.activeElement === item)).toBe(true);
		await page.keyboard.press("Escape");
		await documentType.waitFor({ state: "hidden" });
	} finally {
		await browser.close();
		server.stop(true);
	}
});
