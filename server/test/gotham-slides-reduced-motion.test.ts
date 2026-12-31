import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;
const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-detail.tsx`], target: "browser" });
const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text() ?? "";
const css =
	(await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) +
	(await Bun.file(`${root}/web/gotham/gotham.css`).text()) +
	(await Bun.file(`${root}/web/gotham/slides.css`).text());

test("Slides outline and thumbnail hover fades respect reduced motion", async () => {
	expect(built.success).toBe(true);
	const deck = {
		id: "motion-deck",
		title: "Motion test",
		slides: [
			{ id: "one", kind: "text", title: "Overview", body: "Summary" },
			{ id: "two", kind: "text", title: "Next", body: "" },
		],
	};
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
			if (path === "/compass/api/search") return Response.json([]);
			if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
			if (path === "/gotham/api/v1/decks/motion-deck") return Response.json({ ...deck, updatedAt: new Date().toISOString() });
			return new Response(
				'<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>',
				{ headers: { "content-type": "text/html" } },
			);
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1157, height: 636 }, reducedMotion: "reduce" });
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=motion-deck`);
		const section = page.locator(".gx-sl-section").first();
		await section.waitFor();
		await section.hover();
		expect(await section.evaluate((node) => getComputedStyle(node).transitionDuration)).toBe("0s");
		await page.getByRole("button", { name: "Thumbnails", exact: true }).click();
		const thumb = page.locator(".gx-sl-thumb").first();
		await thumb.hover();
		expect(await thumb.evaluate((node) => getComputedStyle(node).transitionDuration)).toBe("0s");
		await page.mouse.move(0, 0);
		expect(await thumb.evaluate((node) => getComputedStyle(node).transitionDuration)).toBe("0s");
		await page.emulateMedia({ reducedMotion: "no-preference" });
		expect(await thumb.evaluate((node) => getComputedStyle(node).transitionDuration)).toBe("0.12s");
		expect(await section.evaluate((node) => getComputedStyle(node).transitionDuration)).toBe("0.12s");
	} finally {
		await browser?.close();
		server.stop(true);
	}
});
