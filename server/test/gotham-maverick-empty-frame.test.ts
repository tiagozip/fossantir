import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;

test("short empty review keeps leading content reachable from the scroll origin", async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!output) throw new Error("Missing browser bundle");
	const js = await output.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objects/stores")) return Response.json({ data: [{ __apiName: "stores", __primaryKey: "coast", __title: "Coastal survey station", lat: 43, lon: -70 }] });
			if (path.includes("/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div class="gx-shell"><main id="root" class="gx-main"></main></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.route("https://**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
		await page.goto(`http://localhost:${server.port}/workspace/maverick`);
		await page.locator(".gx-mv-card").first().waitFor();
		await page.getByRole("button", { name: "All images", exact: true }).click();
		await page.locator(".bp6-menu").getByText("Reviewed", { exact: true }).click();
		const empty = page.locator(".gx-mv-stage > .bp6-non-ideal-state");
		await page.getByText("No images match this view", { exact: true }).waitFor();
		for (const height of [168, 644]) {
			await page.setViewportSize({ width: 1154, height });
			const bounds = await empty.evaluate((element) => {
				element.scrollTop = 0;
				const frame = element.getBoundingClientRect();
				const children = [...element.children].map((child) => child.getBoundingClientRect());
				return { top: frame.top, bottom: frame.bottom, first: Math.min(...children.map((child) => child.top)), last: Math.max(...children.map((child) => child.bottom)) };
			});
			expect(bounds.first).toBeGreaterThanOrEqual(bounds.top);
			if (height === 644) expect(Math.abs((bounds.first + bounds.last) / 2 - (bounds.top + bounds.bottom) / 2)).toBeLessThan(1);
		}
		await page.setViewportSize({ width: 1154, height: 168 });
		await page.getByRole("button", { name: "Show all images", exact: true }).click();
		expect(await page.locator(".gx-mv-card").count()).toBeGreaterThan(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
