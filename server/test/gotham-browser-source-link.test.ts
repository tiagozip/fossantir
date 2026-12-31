import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("source object action retains reserved characters in the object key", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const source = "entity/north/a&b#c%2F";
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Sample", body: "Text", source, annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "entity", displayName: "Entity", primaryKey: "id", properties: {} }] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 720, height: 600 } });
		await page.goto(`http://127.0.0.1:${server.port}/`);
		await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions" }).click();
		await page.getByRole("menuitem", { name: "Open source object" }).click();
		expect(new URL(page.url()).searchParams.get("object")).toBe(source);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
