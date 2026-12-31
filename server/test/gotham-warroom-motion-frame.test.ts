import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("collapses and expands the facet pane without animation when reduced motion is requested", async () => {
	const build = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const own = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham assets");
	const css = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const room = { id: "room-1", title: "Harbor review", status: "active", createdAt: "2025-01-02", updatedAt: "2025-01-02", objects: [], tasks: [], log: [], members: [] };
	const browser = await chromium.launch();
	try {
		for (const reducedMotion of ["reduce", "no-preference"] as const) {
			const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion });
			await page.route("**/*", (route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/workspace/operation") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
				if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
				if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css + own });
				if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: {}, defaults: {} } });
				if (path === "/gotham/api/v1/rooms") return route.fulfill({ json: { data: [room] } });
				return route.fulfill({ json: { data: [] } });
			});
			await page.goto("http://localhost:8952/workspace/operation");
			const facets = page.getByRole("complementary", { name: "Facets" });
			const collapse = facets.getByRole("button", { name: "Collapse facets" });
			await collapse.waitFor();
			const transition = await page.locator(".gx-wr").evaluate((element) => {
				const style = getComputedStyle(element);
				return { property: style.transitionProperty, duration: style.transitionDuration };
			});
			expect(transition).toEqual(reducedMotion === "reduce" ? { property: "none", duration: "0s" } : { property: "grid-template-columns", duration: "0.2s" });
			await collapse.click();
			await facets.getByRole("button", { name: "Expand facets" }).waitFor();
			if (reducedMotion === "no-preference") await facets.evaluate((element) => Promise.all((element.parentElement?.getAnimations() ?? []).map((animation) => animation.finished)));
			expect((await facets.boundingBox())?.width).toBe(32);
			await facets.getByRole("button", { name: "Expand facets" }).click();
			await facets.getByRole("button", { name: "Collapse facets" }).waitFor();
			if (reducedMotion === "reduce") expect((await facets.boundingBox())?.width).toBe(200);
			await page.close();
		}
	} finally {
		await browser.close();
	}
});
