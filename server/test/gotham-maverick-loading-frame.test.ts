import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;

test("short load errors keep leading content reachable without losing tall centering", async () => {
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
			if (path.includes("/objects/")) return new Response(null, { status: 503 });
			if (path.includes("/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div class="gx-shell"><main id="root" class="gx-main"></main></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.goto(`http://localhost:${server.port}/workspace/maverick`);
		await page.getByText("Could not load images", { exact: true }).waitFor();
		for (const [width, height] of [[1154, 80], [320, 80], [1154, 644]]) {
			await page.setViewportSize({ width, height });
			const bounds = await page.locator(".gx-mv-loading").evaluate((element) => {
				element.scrollTop = 0;
				const frame = element.getBoundingClientRect();
				const content = element.firstElementChild?.getBoundingClientRect();
				if (!content) throw new Error("Missing error content");
				return { top: frame.top, bottom: frame.bottom, first: content.top, last: content.bottom };
			});
			expect({ width, height, leadingContentReachable: bounds.first >= bounds.top }).toMatchObject({ leadingContentReachable: true });
			if (height === 644) expect(Math.abs((bounds.first + bounds.last) / 2 - (bounds.top + bounds.bottom) / 2)).toBeLessThan(1);
			await page.getByRole("button", { name: "Retry", exact: true }).click({ trial: true });
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120000);
