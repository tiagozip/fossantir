import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;
const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-detail.tsx`], target: "browser" });
const js = await build.outputs.find((file) => file.path.endsWith(".js"))?.text() ?? "";
const css = (await Promise.all([
	"node_modules/@blueprintjs/core/lib/css/blueprint.css",
	"web/gotham/gotham.css",
	"web/gotham/slides.css",
].map((path) => Bun.file(`${root}/${path}`).text()))).join("");

test("slides loading spinners use readable system ink only in forced colors", async () => {
	const pending = Promise.withResolvers<{ data: unknown[] }>();
	const search = Promise.withResolvers<void>();
	const deck = { id: "loading-deck", title: "Loading fixture", slides: [{ id: "one", kind: "text", title: "Overview", body: "Summary" }] };
	const server = Bun.serve({ port: 0, idleTimeout: 0, async fetch(request) {
		const { pathname } = new URL(request.url);
		if (pathname === "/gotham/api/v1/decks") return Response.json(await pending.promise);
		if (pathname === `/gotham/api/v1/decks/${deck.id}`) return Response.json(deck);
		if (pathname === "/compass/api/search") {
			await search.promise;
			return Response.json([]);
		}
		if (pathname === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (pathname === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	try {
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp`);
			const loading = page.locator(".gx-sl-loading");
			const head = loading.locator(".bp6-spinner-head");
			const track = loading.locator(".bp6-spinner-track");
			const stroke = (node: Element) => getComputedStyle(node).stroke;
			expect(await head.evaluate(stroke)).toBe("rgb(143, 153, 168)");
			for (const colorScheme of ["light", "dark"] as const) {
				await page.emulateMedia({ colorScheme, forcedColors: "active" });
				const ink = await loading.evaluate((node) => getComputedStyle(node).color);
				expect(await head.evaluate(stroke)).toBe(ink);
				expect(await track.evaluate(stroke)).not.toBe(ink);
			}
			await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=${deck.id}`);
			await page.getByRole("button", { name: "Decks", exact: true }).click();
			const loadingRow = page.getByRole("menuitem", { name: "Loading decks…" });
			const menuHead = loadingRow.locator(".bp6-spinner-head");
			expect(await loadingRow.getAttribute("aria-disabled")).toBe("true");
			expect(await menuHead.evaluate(stroke)).toBe(await loadingRow.evaluate((node) => getComputedStyle(node).color));
			pending.resolve({ data: [deck] });
			await loadingRow.waitFor({ state: "detached" });
			await page.keyboard.press("Escape");
			await page.getByRole("button", { name: "Add related map" }).click();
			const picker = page.locator(".gx-sl-picker");
			const indicator = picker.getByRole("status", { name: "Loading related maps" });
			expect(await indicator.locator(".bp6-spinner-head").evaluate(stroke)).toBe(await picker.evaluate((node) => getComputedStyle(node).color));
			search.resolve();
			await indicator.waitFor({ state: "detached" });
		} finally {
			await browser.close();
		}
	} finally {
		pending.resolve({ data: [] });
		search.resolve();
		server.stop(true);
	}
});
