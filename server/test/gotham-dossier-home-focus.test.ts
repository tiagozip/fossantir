import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([1165, 320])("clearing the filter and trashing reports preserve keyboard focus at %s pixels", async (width) => {
	const result = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const script = await result.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const pending = Promise.withResolvers<void>();
	let reports = ["First", "Second"];
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (request.method === "DELETE") {
				await pending.promise;
				reports = reports.filter((title) => title !== path.split("/").pop());
				return new Response(null, { status: 204 });
			}
			if (path === "/gotham/api/v1/dossiers") return Response.json({ data: reports.map((title) => ({ id: title, title, updatedAt: "2024-01-01" })) });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		await page.goto(`http://localhost:${server.port}/workspace/dossier`);
		const filter = page.getByRole("textbox", { name: "Filter dossiers by title" });
		await filter.fill("No such report");
		await page.getByRole("button", { name: "Clear filter" }).press("Enter");
		await page.getByRole("button", { name: "Move First to the trash" }).waitFor();
		expect(await filter.inputValue()).toBe("");
		expect(await filter.evaluate((el) => el === document.activeElement)).toBe(true);
		await page.getByRole("button", { name: "Move First to the trash" }).focus();
		expect(await page.getByRole("button", { name: "Move First to the trash" }).evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
		await page.keyboard.press("Enter");
		await page.getByRole("button", { name: "Move First to the trash" }).waitFor({ state: "visible" });
		const next = page.getByRole("button", { name: "Move Second to the trash" });
		expect(await next.evaluate((el) => el === document.activeElement)).toBe(true);
		pending.resolve();
		await page.getByRole("button", { name: "Move First to the trash" }).waitFor({ state: "detached" });
		await next.press("Enter");
		await next.waitFor({ state: "detached" });
		expect(await filter.evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		pending.resolve();
		await browser?.close();
		await server.stop(true);
	}
});
