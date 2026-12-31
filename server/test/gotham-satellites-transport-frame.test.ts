import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
		if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
		if (path.endsWith("/prefs")) return Response.json({ stars: [] });
		if (path === "/gotham/api/satellites") return Response.json({ count: 0, refreshedAt: null, satellites: [] });
		if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
}, 240_000);

afterAll(() => {
	server?.stop(true);
});

for (const width of [200, 224, 240, 256, 280, 319, 320, 390, 480, 481, 500, 540, 541, 854, 1920]) {
	test(`satellite transport controls remain visible and usable at ${width}px`, async () => {
		const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
		try {
			const page = await browser.newPage({ viewport: { width, height: 480 } });
			await page.route("https://**/*", (route) => route.abort());
			await page.addInitScript(() => {
				window.Worker = class { postMessage() {} terminate() {} } as unknown as typeof Worker;
			});
			await page.goto(`${server.url}workspace/satellites`);
			await page.locator(".gx-sat-tl-time").waitFor();
			for (let step = 0; step < 4; step++) await page.getByRole("button", { name: "Change speed", exact: true }).click();
			await page.getByRole("button", { name: "Change speed", exact: true }).filter({ hasText: "600x" }).waitFor();
			await page.setViewportSize({ width, height: 480 });
			const geometry = await page.locator(".gx-sat-timeline").evaluate((timeline) => {
				const bounds = timeline.getBoundingClientRect();
				const transport = timeline.querySelector(".gx-sat-tl-row");
				const ruler = timeline.querySelector(".gx-sat-tl-ruler");
				if (!transport || !ruler) throw new Error("Missing satellite timeline regions");
				const row = transport.getBoundingClientRect();
				const rulerRect = ruler.getBoundingClientRect();
				const controls = [...timeline.querySelectorAll(".gx-sat-tl-row button,.gx-sat-tl-time")];
				const ticks = [...ruler.querySelectorAll<HTMLElement>(".gx-sat-tl-tick")]
					.filter((tick) => getComputedStyle(tick).display !== "none")
					.map((tick) => tick.getBoundingClientRect());
				const ticksContained = ticks.length > 0 && ticks.every((rect, index) => rect.left >= rulerRect.left && rect.right <= rulerRect.right && (index === 0 || ticks[index - 1].right <= rect.left));
				return { contained: controls.every((control) => {
					const rect = control.getBoundingClientRect();
					return rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= row.top && rect.bottom <= row.bottom;
				}), rulerContained: rulerRect.bottom <= bounds.bottom, ticksContained, scrollWidth: timeline.scrollWidth, clientWidth: timeline.clientWidth };
			});
			expect(geometry.contained).toBe(true);
			expect(geometry.rulerContained).toBe(true);
			expect(geometry.ticksContained).toBe(true);
			expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
			const pause = page.getByRole("button", { name: "Pause", exact: true });
			await pause.click();
			await page.getByRole("button", { name: "Play", exact: true }).waitFor();
			await page.getByRole("button", { name: "Go Live", exact: true }).click();
			await pause.waitFor();
			for (let step = 0; step < 4; step++) await page.getByRole("button", { name: "Change speed", exact: true }).click();
			await page.getByRole("button", { name: "Change speed", exact: true }).filter({ hasText: "600x" }).waitFor();
		} finally {
			await browser.close();
		}
	}, 60_000);
}
