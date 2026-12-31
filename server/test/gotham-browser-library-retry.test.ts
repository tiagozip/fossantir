import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps the document retry focused and single-flight after repeated failure", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	let requests = 0;
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") {
				requests++;
				if (requests === 2) await release.promise;
				return Response.json({}, { status: 503 });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const retry = page.locator(".gx-br-view").getByRole("button", { name: "Retry" });
		await retry.waitFor();
		await retry.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector('.gx-br-list[aria-busy="true"]') !== null);
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await retry.getAttribute("aria-disabled")).toBe("true");
		await page.keyboard.press("Enter");
		expect(requests).toBe(2);
		release.resolve();
		await page.waitForFunction(() => document.querySelector('.gx-br-list[aria-busy="false"]') !== null);
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await retry.getAttribute("aria-disabled")).toBe("false");
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});

test("keeps document retry focus through failure and hands it to recovered results", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	let requests = 0;
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") {
				requests++;
				if (requests === 2) await release.promise;
				if (requests < 3) return Response.json({}, { status: 503 });
				return Response.json({ data: [{ id: "alpha", title: "Alpha", body: "Body", annotations: [] }] });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const retry = page.locator(".gx-br-view").getByRole("button", { name: "Retry" });
		await retry.waitFor();
		await retry.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector('.gx-br-list[aria-busy="true"]') !== null);
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await retry.getAttribute("aria-disabled")).toBe("true");
		await page.keyboard.press("Enter");
		expect(requests).toBe(2);
		release.resolve();
		await page.waitForFunction(() => document.querySelector('.gx-br-list[aria-busy="false"]') !== null);
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(await retry.getAttribute("aria-disabled")).toBe("false");
		await page.keyboard.press("Enter");
		const recovered = page.locator(".gx-br-result").filter({ hasText: "Alpha" });
		await recovered.waitFor();
		expect(await recovered.evaluate((element) => document.activeElement === element)).toBe(true);
		for (const moveFocus of [false, true]) {
			const recovery = Promise.withResolvers<void>();
			let reads = 0;
			await page.route("**/gotham/api/v1/documents", async (route) => {
				if (++reads === 1) return route.fulfill({ status: 503, json: {} });
				await recovery.promise;
				return route.fulfill({ json: { data: [] } });
			});
			try {
				await page.reload();
				const listRetry = page.locator(".gx-br-list").getByRole("button", { name: "Retry" });
				await listRetry.waitFor();
				await listRetry.focus();
				await page.keyboard.press("Enter");
				await page.waitForFunction(() => document.querySelector('.gx-br-list[aria-busy="true"]') !== null);
				const keyword = page.getByRole("textbox", { name: "Keyword" });
				const destination = moveFocus ? page.getByRole("button", { name: "Search", exact: true }) : keyword;
				if (moveFocus) await destination.focus();
				recovery.resolve();
				await page.getByRole("heading", { name: "No documents", exact: true }).waitFor();
				expect(await destination.evaluate((element) => document.activeElement === element)).toBe(true);
			} finally {
				recovery.resolve();
				await page.unroute("**/gotham/api/v1/documents");
			}
		}
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
