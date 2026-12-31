import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("retains object retry focus through failure and empty recovery", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	let requests = 0;
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") {
				requests++;
				if (requests === 2) await release.promise;
				return requests < 3 ? Response.json({}, { status: 503 }) : Response.json({ data: [] });
			}
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const retry = page.getByRole("button", { name: "Retry objects" });
		await retry.waitFor();
		await retry.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector('[aria-busy="true"]') !== null);
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await retry.getAttribute("aria-disabled")).toBe("true");
		await page.keyboard.press("Enter");
		expect(requests).toBe(2);
		release.resolve();
		await page.waitForFunction(() => document.querySelector('[aria-busy="true"]') === null);
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await retry.getAttribute("aria-disabled")).toBe("false");
		await page.keyboard.press("Enter");
		await page.getByRole("heading", { name: "No documents", exact: true }).waitFor();
		expect(await page.getByRole("textbox", { name: "Keyword" }).evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
