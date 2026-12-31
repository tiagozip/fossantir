import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([1165, 320])("creating a dossier preserves keyboard focus while the request fails at %d px", async (width) => {
	const result = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!result.success) throw new Error(result.logs.map(String).join("\n"));
	const script = await result.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const pending = Promise.withResolvers<void>();
	let creations = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers" && request.method === "POST") {
				creations++;
				if (creations === 1) await pending.promise;
				return Response.json({}, { status: 503 });
			}
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		await page.goto(`http://localhost:${server.port}/workspace/dossier`);
		const create = page.getByRole("button", { name: "New dossier", exact: true }).first();
		const more = page.getByRole("button", { name: "More ways to create" });
		const filter = page.getByRole("textbox", { name: "Filter dossiers by title" });
		await create.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector<HTMLButtonElement>(".gx-ds-home-head .bp6-button")?.disabled);
		expect(await more.evaluate((element) => element === document.activeElement)).toBe(true);
		await filter.focus();
		pending.resolve();
		await page.getByRole("alert").getByText("Could not create dossier. Try again.").waitFor();
		expect(await filter.evaluate((element) => element === document.activeElement)).toBe(true);
		await create.focus();
		const secondResponse = page.waitForResponse((response) => response.url().endsWith("/gotham/api/v1/dossiers") && response.request().method() === "POST");
		await page.keyboard.press("Enter");
		expect((await secondResponse).status()).toBe(503);
		await page.getByRole("alert").getByText("Could not create dossier. Try again.").waitFor();
		expect(creations).toBe(2);
	} finally {
		pending.resolve();
		await browser?.close();
		await server.stop(true);
	}
});
