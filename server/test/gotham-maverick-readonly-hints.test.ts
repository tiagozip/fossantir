import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("public read-only review advertises navigation but not unavailable review commands", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-state.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing fixture bundle");
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path.includes("/objects/airports")) return Response.json({ data: [{ __apiName: "airports", __primaryKey: "one", __title: "First airport", lat: 40, lon: -74 }] });
			if (path.includes("/objects/")) return Response.json({ data: [] });
			return new Response(`<html class="bp6-dark"><body class="bp6-dark"><div id="root"${path === "/public" ? ' data-public-token="sample"' : ""}></div><script src="/app.js"></script></body></html>`, { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/public`);
		await page.locator(".gx-mv-thumb").first().waitFor();
		const hints = page.locator(".gx-mv-keys");
		expect(await hints.innerText()).toContain("image");
		for (const word of ["confirm", "dismiss", "relabel"]) expect(await hints.innerText()).not.toContain(word);
		expect(await page.getByRole("button", { name: "Confirm", exact: true }).count()).toBe(0);
		await page.goto(`http://localhost:${server.port}/workspace/maverick`);
		await hints.waitFor();
		for (const word of ["confirm", "dismiss", "relabel", "image"]) expect(await hints.innerText()).toContain(word);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
