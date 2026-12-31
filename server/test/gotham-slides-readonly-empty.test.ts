import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("read-only empty deck explains the empty preview with sections shown or hidden", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Empty briefing", slides: [] };
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/slides.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh" data-public-token="tok"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		const preview = page.getByRole("region", { name: "Slide preview" });
		await preview.waitFor();
		const checkEmpty = async () => {
			expect(await preview.getByRole("heading", { name: "Empty deck", exact: true }).count()).toBe(1);
			expect(await page.getByRole("heading", { name: "Empty deck", exact: true }).count()).toBe(1);
			expect(await page.getByRole("button", { name: "Present", exact: true }).isDisabled()).toBe(true);
		};
		await checkEmpty();
		await page.getByRole("button", { name: "Hide sections", exact: true }).press("Enter");
		await checkEmpty();
		await page.getByRole("button", { name: "Show sections", exact: true }).press("Enter");
		await checkEmpty();
	} finally {
		await browser.close();
		server.stop(true);
	}
});
