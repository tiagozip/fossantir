import { expect, test } from "bun:test";

const { chromium } = await import("playwright");

test("Download submits visible documents in order and names the exported file", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const documents = [{ id: "a", title: "Alpha", body: "First", annotations: [] }, { id: "b", title: "Bravo", body: "Second", annotations: [] }, { id: "c", title: "Charlie", body: "Third", annotations: [] }];
	let payload: { documents: { title: string; body: string }[] } | undefined;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: documents });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			if (path === "/gotham/api/browser/export/docx") {
				payload = await request.json();
				return new Response("document", { headers: { "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" } });
			}
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 }, acceptDownloads: true });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").nth(2).waitFor();
		await page.getByRole("textbox", { name: "Keyword" }).fill("Alpha");
		await page.getByRole("button", { name: "Search", exact: true }).click();
		await page.locator(".gx-br-result").nth(1).waitFor({ state: "detached" });
		await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions" }).click();
		const download = page.waitForEvent("download");
		await page.getByRole("menuitem", { name: "Download 1 object as .docx" }).click();
		expect((await download).suggestedFilename()).toBe("browser-results-1.docx");
		expect(payload).toEqual({ documents: [{ title: "Alpha", body: "First" }] });
	} finally {
		await browser.close();
		server.stop(true);
	}
});
