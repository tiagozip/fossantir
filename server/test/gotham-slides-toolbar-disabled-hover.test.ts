import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;
const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-detail.tsx`], target: "browser" });
const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text() ?? "";
const css =
	(await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) +
	(await Bun.file(`${root}/web/gotham/gotham.css`).text()) +
	(await Bun.file(`${root}/web/gotham/slides.css`).text());

test("disabled Slides toolbar controls do not adopt active hover paint", async () => {
	expect(built.success).toBe(true);
	const deck = {
		id: "hover-deck",
		title: "Hover test",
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
			if (path === "/gotham/api/v1/decks/hover-deck") return Response.json({ ...deck, updatedAt: new Date().toISOString() });
			return new Response(
				'<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>',
				{ headers: { "content-type": "text/html" } },
			);
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1157, height: 636 } });
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=hover-deck`);
		const disabledMove = page.getByRole("button", { name: "Move slide up", exact: true });
		await disabledMove.waitFor();
		expect(await disabledMove.isDisabled()).toBe(true);
		await disabledMove.hover({ force: true });
		expect(await disabledMove.evaluate((node) => ({ color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor }))).toEqual({
			color: "rgb(95, 107, 124)",
			background: "rgba(0, 0, 0, 0)",
		});
		const enabledHide = page.getByRole("button", { name: "Hide form", exact: true });
		await enabledHide.hover();
		expect(await enabledHide.evaluate((node) => ({ color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor }))).toEqual({
			color: "rgb(28, 33, 39)",
			background: "rgb(231, 233, 238)",
		});
	} finally {
		await browser?.close();
		server.stop(true);
	}
});
