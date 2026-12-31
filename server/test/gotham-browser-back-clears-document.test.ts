import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("leaving the document param behind stops the reader from saving over the previous document", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const documents = [
		{ id: "alpha", title: "Alpha", body: "Alpha body", annotations: [] },
		{ id: "beta", title: "Beta", body: "Beta body", annotations: [] },
	];
	const writes: string[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: documents });
			if (path.startsWith("/gotham/api/v1/documents/") && request.method === "PUT") {
				writes.push(path.split("/").pop() ?? "");
				return Response.json(await request.json());
			}
			if (path.startsWith("/gotham/api/v1/documents/")) {
				const found = documents.find((item) => item.id === path.split("/").pop());
				return found ? Response.json(found) : new Response("Not found", { status: 404 });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").nth(1).waitFor();
		const readerTitle = () => page.locator(".gx-br-objtitle").first().textContent();
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/browser?document=beta");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.waitForFunction(() => document.querySelector(".gx-br-objtitle")?.textContent === "Beta");
		expect(await readerTitle()).toBe("Beta");
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/browser");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.waitForFunction(() => document.querySelector(".gx-br-objtitle")?.textContent === "Alpha");
		expect(await readerTitle()).toBe("Alpha");
		expect(new URL(page.url()).searchParams.get("document")).toBe("alpha");
		await page.locator(".browser-reader-actions").click();
		await page.getByRole("menuitem", { name: "Save", exact: true }).click();
		await page.waitForFunction(() => !document.querySelector(".gx-br-reader-menu"));
		await page.waitForFunction(() => !document.querySelector('[aria-label="Saving document"]'));
		expect(writes).toEqual(["alpha"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
