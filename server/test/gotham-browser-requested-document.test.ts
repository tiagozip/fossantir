import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const fixture = async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	return script;
};

const library = [
	{ id: "alpha", title: "Alpha", body: "Alpha body", annotations: [] },
	{ id: "beta", title: "Beta", body: "Beta body", annotations: [] },
];

test("keeps a requested document link while its read is pending, fails and retries", async () => {
	const script = await fixture();
	let reads = 0;
	const held = Promise.withResolvers<void>();
	const second = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: library });
			if (path === "/gotham/api/v1/documents/gamma") {
				reads++;
				if (reads === 1) {
					await held.promise;
					return Response.json({}, { status: 503 });
				}
				if (reads === 2) {
					await second.promise;
					return Response.json({}, { status: 503 });
				}
				return Response.json({ id: "gamma", title: "Gamma", body: "Gamma body", annotations: [] });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser?document=gamma`);
		await page.locator(".gx-br-result").filter({ hasText: "Alpha" }).waitFor();
		await page.getByLabel("Opening document").waitFor();
		expect(new URL(page.url()).searchParams.get("document")).toBe("gamma");
		expect(await page.locator(".gx-br-objtitle").count()).toBe(0);
		held.resolve();
		const alert = page.locator(".gx-br-view [role=alert]").filter({ hasText: "Could not open the requested document." });
		await alert.waitFor();
		expect(new URL(page.url()).searchParams.get("document")).toBe("gamma");
		expect(await page.locator(".gx-br-objtitle").count()).toBe(0);
		const retry = alert.getByRole("button", { name: "Retry" });
		await retry.focus();
		await page.keyboard.press("Enter");
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector('.gx-br-view [role=alert] button[aria-disabled="true"]') !== null);
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(reads).toBe(2);
		second.resolve();
		await page.waitForFunction(() => document.querySelector('.gx-br-view [role=alert] button[aria-disabled="false"]') !== null);
		expect(reads).toBe(2);
		expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.keyboard.press("Enter");
		await page.locator(".gx-br-objtitle", { hasText: "Gamma" }).waitFor();
		expect(reads).toBe(3);
		expect(await alert.count()).toBe(0);
		expect(new URL(page.url()).searchParams.get("document")).toBe("gamma");
		expect(await page.locator(".gx-br-result[aria-pressed=true]").textContent()).toContain("Gamma");
		expect(await page.evaluate(() => document.activeElement?.classList.contains("browser-reader-actions"))).toBe(true);
	} finally {
		held.resolve();
		second.resolve();
		await browser.close();
		server.stop(true);
	}
});

test("opens a requested library document after the list arrives first and leaves a failed link on selection", async () => {
	const script = await fixture();
	const held = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: library });
			if (path === "/gotham/api/v1/documents/beta") {
				await held.promise;
				return Response.json(library[1]);
			}
			if (path === "/gotham/api/v1/documents/gone") return Response.json({}, { status: 503 });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser?document=beta`);
		await page.locator(".gx-br-objtitle", { hasText: "Beta" }).waitFor();
		expect(new URL(page.url()).searchParams.get("document")).toBe("beta");
		held.resolve();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser?document=gone`);
		const alert = page.locator(".gx-br-view [role=alert]").filter({ hasText: "Could not open the requested document." });
		await alert.waitFor();
		await page.locator(".gx-br-result").filter({ hasText: "Alpha" }).click();
		await page.locator(".gx-br-objtitle", { hasText: "Alpha" }).waitFor();
		expect(await alert.count()).toBe(0);
		expect(new URL(page.url()).searchParams.get("document")).toBe("alpha");
	} finally {
		held.resolve();
		await browser.close();
		server.stop(true);
	}
});

test("falls back to the library and reports a deleted requested document instead of blocking the reader", async () => {
	const script = await fixture();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: library });
			if (path === "/gotham/api/v1/documents/deleted") return Response.json({}, { status: 404 });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser?document=deleted`);
		await page.locator(".gx-br-objtitle", { hasText: "Alpha" }).waitFor();
		await page.getByText("The requested document is no longer available.").waitFor();
		expect(await page.locator(".gx-br-view [role=alert]").filter({ hasText: "Could not open the requested document." }).count()).toBe(0);
		expect(await page.locator(".browser-reader-actions").count()).toBe(1);
		await page.locator(".gx-br-result").filter({ hasText: "Beta" }).click();
		await page.locator(".gx-br-objtitle", { hasText: "Beta" }).waitFor();
		expect(await page.getByText("The requested document is no longer available.").count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});

test("clears filters that hide a requested document already in the library", async () => {
	const script = await fixture();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: library });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").filter({ hasText: "Alpha" }).waitFor();
		await page.getByRole("textbox", { name: "Keyword", exact: true }).fill("no-such-text");
		await page.getByRole("button", { name: "Search", exact: true }).click();
		await page.getByRole("heading", { name: "No matching documents" }).waitFor();
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/browser?document=beta");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.locator(".gx-br-objtitle", { hasText: "Beta" }).waitFor({ timeout: 5000 });
		expect(await page.getByRole("textbox", { name: "Keyword", exact: true }).inputValue()).toBe("");
		expect(await page.locator(".gx-br-result").count()).toBeGreaterThan(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
