import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps source-object retry focused during failure and hands focus to the recovered reader", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	let reads = 0;
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents" || path === "/gotham/api/v1/subscriptions") return Response.json({ data: [] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			if (path === "/api/v2/ontologies/fossantir/objects/Person/alpha") {
				reads++;
				if (reads === 2) await release.promise;
				return reads < 3 ? Response.json({}, { status: 503 }) : Response.json({ __apiName: "Person", __primaryKey: "alpha", name: "Alpha" });
			}
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser?object=Person/alpha`);
		const retry = page.locator(".gx-br-view").getByRole("button", { name: "Retry" });
		await retry.waitFor();
		await retry.focus();
		await retry.evaluate((element) => { (element as HTMLElement).click(); (element as HTMLElement).click(); });
		await page.getByLabel("Opening object").waitFor();
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await retry.getAttribute("aria-disabled")).toBe("true");
		await page.keyboard.press("Enter");
		expect(reads).toBe(2);
		release.resolve();
		await page.getByLabel("Opening object").waitFor({ state: "detached" });
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await retry.getAttribute("aria-disabled")).toBe("false");
		await page.keyboard.press("Enter");
		const actions = page.locator(".gx-br-objhead").getByRole("button", { name: "Actions", exact: true });
		await actions.waitFor();
		expect(await actions.evaluate((element) => document.activeElement === element)).toBe(true);
		const recovery = Promise.withResolvers<void>();
		let attempts = 0;
		await page.route("**/api/v2/ontologies/fossantir/objects/Person/alpha", async (route) => {
			if (++attempts === 1) return route.fulfill({ status: 503, json: {} });
			await recovery.promise;
			return route.fulfill({ json: { __apiName: "Person", __primaryKey: "alpha", name: "Alpha" } });
		});
		try {
			await page.reload();
			await retry.waitFor();
			await retry.focus();
			await page.keyboard.press("Enter");
			await page.getByLabel("Opening object").waitFor();
			const keyword = page.getByRole("textbox", { name: "Keyword" });
			await keyword.focus();
			recovery.resolve();
			await actions.waitFor();
			expect(await keyword.evaluate((element) => document.activeElement === element)).toBe(true);
		} finally {
			recovery.resolve();
		}
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
