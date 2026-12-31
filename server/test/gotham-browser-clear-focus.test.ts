import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("returns focus to the keyword field after clearing an empty result set", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Alpha", body: "Body", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const keyword = page.getByRole("textbox", { name: "Keyword" });
		await keyword.fill("No such document");
		await keyword.press("Enter");
		const clear = page.locator(".gx-br-view").getByRole("button", { name: "Clear filters", exact: true });
		await clear.focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-br-result").first().waitFor();
		expect(await keyword.inputValue()).toBe("");
		expect(await keyword.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
