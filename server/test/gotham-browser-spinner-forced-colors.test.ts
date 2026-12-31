import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const luminance = (rgb: string) => {
	const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map((value) => {
		const channel = Number(value) / 255;
		return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
	const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (high + 0.05) / (low + 0.05);
};

test("keeps the document loading spinner visible in forced colors", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const own = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !own) throw new Error("Missing Browser fixture assets");
	const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
	const shell = await Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text();
	const css = core + shell + (await own.text());
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	const server = Bun.serve({
		port: 0,
		idleTimeout: 120,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") {
				await held;
				return Response.json({ data: [] });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const head = page.getByRole("status", { name: "Loading documents" }).locator(".bp6-spinner-head");
		await head.waitFor();
		const paint = () => head.evaluate((el) => ({ stroke: getComputedStyle(el).stroke, surface: getComputedStyle(el.closest(".gx-br-list") ?? document.body).backgroundColor }));
		const normal = await paint();
		expect(normal.stroke).toBe("rgb(143, 153, 168)");
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await paint();
		expect(contrast(forced.stroke, forced.surface === "rgba(0, 0, 0, 0)" ? "rgb(255, 255, 255)" : forced.surface)).toBeGreaterThanOrEqual(3);
		await page.emulateMedia({ forcedColors: "none" });
		expect((await paint()).stroke).toBe(normal.stroke);
	} finally {
		release();
		await browser.close();
		server.stop(true);
	}
});
