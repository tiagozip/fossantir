import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("keeps metadata error content reachable in a short application frame", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${root}/server/test/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const fonts = [[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"], [600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"], [700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"]] as const;
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text() + fonts.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(/fonts/${hash}.woff2)}`).join("");
	const type = { apiName: "people", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } };
	let failTypes = true;
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		const font = fonts.find(([, hash]) => path === `/fonts/${hash}.woff2`);
		if (font) return new Response(Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`), { headers: { "content-type": "font/woff2" } });
		if (path.endsWith("/objectTypes")) return failTypes ? new Response("Unavailable", { status: 503 }) : Response.json({ data: [type] });
		if (path === "/gotham/api/v1/explorations/missing") return new Response("Unavailable", { status: 503 });
		if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" class="gx-main" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const route of ["/workspace/objectExplorer", "/workspace/objectExplorer?exploration=missing"]) {
			failTypes = route === "/workspace/objectExplorer";
			for (const viewport of [{ width: 1161, height: 653 }, { width: 480, height: 180 }, { width: 320, height: 120 }]) {
				await page.setViewportSize(viewport);
				await page.goto(`http://localhost:${server.port}${route}`);
				expect(await page.evaluate(async () => {
					await document.fonts.ready;
					return Promise.all([400, 600, 700].map(async (weight) => (await document.fonts.load(`${weight} 14px source-sans-pro`)).length));
				})).toEqual([1, 1, 1]);
				const retry = page.getByRole("button", { name: "Try again", exact: true });
				await retry.waitFor();
				await retry.focus();
				const error = page.locator(".gx-explorer-error");
				const frame = await error.boundingBox();
				if (!frame) throw new Error("Missing error frame");
				expect(frame.y).toBe(0);
				expect(frame.height).toBe(viewport.height);
				if (viewport.width === 1161) {
					const content = await error.locator(".bp6-non-ideal-state-visual").boundingBox();
					if (!content) throw new Error("Missing desktop error content");
					expect(content.y).toBeGreaterThan(viewport.height / 4);
					expect(content.y).toBeLessThan(viewport.height / 2);
				}
				await error.evaluate((node) => node.scrollTo({ top: 0 }));
				const icon = await error.locator(".bp6-non-ideal-state-visual").boundingBox();
				if (!icon) throw new Error("Missing error icon");
				expect(icon.y).toBeGreaterThanOrEqual(0);
				await retry.scrollIntoViewIfNeeded();
				const button = await retry.boundingBox();
				if (!button) throw new Error("Missing retry button");
				expect(button.y).toBeGreaterThanOrEqual(0);
				expect(button.y + button.height).toBeLessThanOrEqual(viewport.height);
			}
		}

	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
