import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("subscription writes preserve keyboard focus without stealing newer outside focus", async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/subscribe-focus.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing subscription build output");
	const js = await output.text();
	const css = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}`);
		const subscribe = page.getByRole("button", { name: "Subscribe to Example search" });
		await page.waitForFunction(() => !document.querySelector("button")?.disabled);
		let release = () => {};
		let held = new Promise<void>((resolve) => { release = resolve; });
		let writes = 0;
		await page.route("**/gotham/api/v1/subscriptions**", async (route) => {
			if (route.request().method() === "GET") return route.continue();
			writes++;
			await held;
			return route.fulfill({ json: { id: "watch", title: "Example search" } });
		});
		await subscribe.focus();
		await subscribe.press("Enter");
		await page.waitForFunction(() => document.querySelector("button")?.getAttribute("aria-busy") === "true" || document.querySelector("button")?.classList.contains("bp6-loading"));
		expect(await subscribe.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		expect(writes).toBe(1);
		release();
		const unsubscribe = page.getByRole("button", { name: "Unsubscribe from Example search" });
		await unsubscribe.waitFor();
		await page.waitForFunction(() => document.querySelector("button")?.getAttribute("aria-busy") === "false");
		expect(await unsubscribe.evaluate((node) => node === document.activeElement)).toBe(true);
		held = new Promise<void>((resolve) => { release = resolve; });
		await unsubscribe.press("Enter");
		await page.waitForFunction(() => document.querySelector("button")?.classList.contains("bp6-loading"));
		const outside = page.getByRole("button", { name: "Outside target" });
		await outside.click();
		release();
		await subscribe.waitFor();
		await page.waitForFunction(() => document.querySelector("button")?.getAttribute("aria-busy") === "false");
		expect(await outside.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.unroute("**/gotham/api/v1/subscriptions**");
		await page.route("**/gotham/api/v1/subscriptions**", (route) => route.fulfill({ status: 503, body: "unavailable" }));
		await subscribe.focus();
		await subscribe.press("Enter");
		await page.getByRole("alert").filter({ hasText: "Could not save subscription" }).waitFor();
		expect(await subscribe.evaluate((node) => node === document.activeElement)).toBe(true);
		expect(await subscribe.getAttribute("aria-busy")).toBe("false");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
