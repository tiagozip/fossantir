import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("outline jumps scroll instantly when reduced motion is requested", async () => {
	const width = 1165;
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const filler = Array.from({ length: 40 }, (_, index) => ({ type: "p", spans: [{ text: `Paragraph ${index}` }] }));
	const dossier = { id: "report", title: "Motion check", content: [{ type: "h1", spans: [{ text: "Overview" }] }, ...filler, { type: "h2", spans: [{ text: "Notes" }] }] };
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers/report") return Response.json(dossier);
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh;padding-top:27px"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		for (const reducedMotion of ["no-preference", "reduce"] as const) {
			const page = await browser.newPage({ viewport: { width, height: 701 }, reducedMotion });
			await page.goto(`http://localhost:${server.port}/workspace/dossier?dossier=report`);
			const notes = page.getByRole("navigation", { name: "Outline" }).getByRole("button", { name: "Notes" });
			await notes.waitFor();
			await page.evaluate(() => {
				const original = Element.prototype.scrollIntoView;
				(window as unknown as { seen: unknown[] }).seen = [];
				Element.prototype.scrollIntoView = function (arg?: boolean | ScrollIntoViewOptions) {
					(window as unknown as { seen: unknown[] }).seen.push(typeof arg === "object" ? arg.behavior : "legacy");
					return original.call(this, arg as ScrollIntoViewOptions);
				};
			});
			await notes.click();
			const seen = await page.evaluate(() => (window as unknown as { seen: unknown[] }).seen);
			expect(seen).toEqual([reducedMotion === "reduce" ? "instant" : "smooth"]);
			await page.close();
		}
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 180_000);
