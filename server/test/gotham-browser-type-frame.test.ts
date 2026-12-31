import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps populated Type picker options visible by keyboard in compact frames", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const types = Array.from({ length: 10 }, (_, index) => ({ apiName: `Type${index}`, displayName: `Object Type ${index}`, primaryKey: "id", properties: {} }));
	const documents = types.map((type, index) => ({ id: `d${index}`, title: `Document ${index}`, source: `${type.apiName}/key`, body: "Body", annotations: [] }));
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
		if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
		if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/documents") return Response.json({ data: documents });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: types });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		for (const height of [615, 200, 160]) {
			const page = await browser.newPage({ viewport: { width: height === 615 ? 1171 : 320, height } });
			await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
			await page.locator(".gx-br-objtitle").waitFor();
			const trigger = page.getByRole("button", { name: "Pick types" });
			await trigger.click();
			const menu = page.locator(".gx-br-type-menu .bp6-menu");
			const options = menu.getByRole("menuitemcheckbox");
			await options.last().waitFor();
			expect(await options.count()).toBe(10);
			await options.first().focus();
			for (const key of ["End", "Home"]) {
				await page.keyboard.press(key);
				await page.waitForTimeout(200);
				expect(await menu.evaluate((element) => {
					const frame = element.getBoundingClientRect();
					const active = document.activeElement?.getBoundingClientRect();
					return frame.top >= 0 && frame.bottom <= innerHeight && !!active && active.top >= frame.top && active.bottom <= frame.bottom;
				})).toBe(true);
			}
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "hidden" });
			expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
			await page.close();
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240000);
