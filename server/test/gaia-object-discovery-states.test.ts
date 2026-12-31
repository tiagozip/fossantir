import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { expect as check } from "../../scripts/playwright-expect";

test("Create object metadata retries expose pending feedback and preserve keyboard focus", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const script = build.outputs.find(item => item.path.endsWith(".js"));
	const style = build.outputs.find(item => item.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing build outputs");
	const js = await script.text();
	const css = `${await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text()}\n${await style.text()}`;
	let requests = 0;
	let release: (() => void) | undefined;
	let requested = () => {};
	const initialRequest = new Promise<void>(resolve => { requested = resolve; });
	const server = Bun.serve({ port: 0, idleTimeout: 0, async fetch(req) {
		const path = new URL(req.url).pathname;
		if (path === "/workspace/gaiaHomeApp") return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, defaults: { gaiaBasemap: "dark" }, apps: { gaia: { enabled: true } } });
		if (path === "/gotham/api/users/me") return Response.json({ id: "u1", username: "editor", displayName: "Editor" });
		if (path.endsWith("/prefs")) return Response.json({ stars: [], favorites: [], muted: [], seen: {} });
		if (path.endsWith("/fullMetadata")) {
			const attempt = ++requests;
			await new Promise<void>(resolve => { release = resolve; requested(); });
			return attempt < 3 ? Response.json({}, { status: 503 }) : Response.json({ objectTypes: {}, actionTypes: {}, interfaceTypes: {} });
		}
		return Response.json({ data: [] });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
		await page.route("**/*", route => new URL(route.request().url()).origin === `http://localhost:${server.port}` ? route.continue() : route.abort());
		await page.goto(`http://localhost:${server.port}/workspace/gaiaHomeApp`);
		const create = page.getByRole("button", { name: "Create object", exact: true });
		await create.click();
		await initialRequest;
		await check(page.getByText("Loading object types", { exact: true })).toBeVisible();
		await check(page.getByText("No compatible object types configured.", { exact: true })).not.toBeVisible();
		expect(requests).toBe(1);
		release?.();
		const alert = page.getByRole("alert").filter({ hasText: "Object types could not be loaded." });
		await check(alert).toBeVisible();
		await alert.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		expect(await create.evaluate(el => el === document.activeElement)).toBe(true);
		await check(page.getByText("Loading object types", { exact: true })).toBeVisible();
		await check(page.getByText("No compatible object types configured.", { exact: true })).not.toBeVisible();
		await page.waitForFunction(() => !document.querySelector('[role="alert"]'));
		expect(requests).toBe(2);
		release?.();
		await check(alert).toBeVisible();
		expect(await create.evaluate(el => el === document.activeElement)).toBe(true);
		await alert.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		await check(page.getByText("Loading object types", { exact: true })).toBeVisible();
		const search = page.getByRole("textbox", { name: "Search this map", exact: true });
		await search.fill("retain focus");
		await page.waitForFunction(() => !document.querySelector('[role="alert"]'));
		expect(requests).toBe(3);
		release?.();
		await check(page.getByText("No compatible object types configured.", { exact: true })).toBeVisible();
		await check(page.getByText("Loading object types", { exact: true })).not.toBeVisible();
		expect(await search.evaluate(el => el === document.activeElement)).toBe(true);
		expect(await search.inputValue()).toBe("retain focus");
	} finally {
		release?.();
		await browser.close();
		server.stop(true);
	}
}, 240_000);
