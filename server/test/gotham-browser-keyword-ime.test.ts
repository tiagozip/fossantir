import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("does not apply the keyword while an IME composition is being committed", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "one", title: "Alpha", body: "Body", annotations: [] }, { id: "two", title: "Beta", body: "Body", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const results = page.locator(".gx-br-result");
		await expect(results.count()).resolves.toBe(2);
		const keyword = page.getByRole("textbox", { name: "Keyword" });
		await keyword.fill("Alpha");
		await keyword.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true });
		expect(await results.count()).toBe(2);
		await keyword.press("Enter");
		expect(await results.count()).toBe(1);
		expect(await results.first().innerText()).toContain("Alpha");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
