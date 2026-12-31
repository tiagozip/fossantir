import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps focus in the annotation list after a write disables its controls or removes the pressed one", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const gate = Promise.withResolvers<void>();
	let hold = false;
	const annotations = [
		{ id: "n1", start: 0, end: 1, text: "B", links: [] },
		{ id: "n2", start: 1, end: 2, text: "o", links: [] },
	];
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "A", body: "Body", annotations }] });
			if (path.startsWith("/gotham/api/v1/documents/")) {
				if (hold) await gate.promise;
				return Response.json({ id: "a", title: "A", body: "Body", ...(await request.json()) });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const remove = page.getByRole("button", { name: "Delete annotation" });
		const tag = page.getByRole("button", { name: "Tag object" });
		await remove.first().waitFor();
		hold = true;
		await tag.nth(1).focus();
		await remove.first().click();
		await page.getByText("Saving changes", { exact: true }).waitFor();
		const during = await page.evaluate(() => !!document.activeElement?.closest(".gx-br-note-actions, .gx-br-reader") || document.activeElement !== document.body);
		expect(during).toBe(true);
		gate.resolve();
		await page.getByText("Saving changes", { exact: true }).waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement !== document.body);
		hold = false;
		await remove.first().focus();
		await page.keyboard.press("Enter");
		await remove.first().waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement !== document.body);
		expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
