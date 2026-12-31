import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps keyboard focus in New document while a create is pending and after it fails", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const gate = Promise.withResolvers<void>();
	let posts = 0;
	let fail = true;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents" && request.method === "POST") {
				posts++;
				if (posts === 1) await gate.promise;
				if (fail) return new Response("{}", { status: 500 });
				return Response.json({ id: "n", title: "Attempt", body: "", annotations: [] });
			}
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "Alpha", body: "Body", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		await page.getByRole("button", { name: "New document" }).first().click();
		const dialog = page.getByRole("dialog", { name: "New document" });
		const title = dialog.getByRole("textbox", { name: "Title" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Title");
		await title.fill("Attempt");
		await page.keyboard.press("Enter");
		await dialog.getByRole("button", { name: "Create" }).waitFor();
		const inside = () => page.evaluate(() => !!document.activeElement?.closest(".gx-br-new-dialog"));
		expect(await inside()).toBe(true);
		gate.resolve();
		await dialog.getByRole("alert").waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Title");
		expect(await inside()).toBe(true);
		fail = false;
		await page.keyboard.press("Enter");
		await dialog.waitFor({ state: "detached" });
		expect(posts).toBe(2);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
