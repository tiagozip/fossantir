import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const out = process.argv[2];
if (!out) throw new Error("Usage: bun scripts/gotham/browser-menu-capture.ts out.png");
const target = resolve(out);
const root = new URL("../../", import.meta.url).pathname;
const fixture = `${root}server/test/fixtures/browser-link-tooltip.tsx`;
const built = await Bun.build({ entrypoints: [fixture], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
if (!built.success) throw new Error(built.logs.map(String).join("\n"));
const script = built.outputs.find((output) => output.path.endsWith(".js"));
const style = built.outputs.find((output) => output.path.endsWith(".css"));
if (!script || !style) throw new Error("Missing Browser fixture assets");
const fonts = {
	"/regular.woff2": `${root}bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2`,
	"/semibold.woff2": `${root}bundles/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2`,
	"/bold.woff2": `${root}bundles/frontend/9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885.woff2`,
};
const faces = '@font-face{font-family:source-sans-pro;font-weight:400;src:url(/regular.woff2) format("woff2")}@font-face{font-family:source-sans-pro;font-weight:600;src:url(/semibold.woff2) format("woff2")}@font-face{font-family:source-sans-pro;font-weight:700;src:url(/bold.woff2) format("woff2")}';
const server = Bun.serve({
	port: 0,
	fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
		if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
		if (path === "/blueprint.css") return new Response(Bun.file(`${root}node_modules/@blueprintjs/core/lib/css/blueprint.css`), { headers: { "content-type": "text/css" } });
		if (path === "/gotham.css") return new Response(Bun.file(`${root}web/gotham/gotham.css`), { headers: { "content-type": "text/css" } });
		if (path in fonts) return new Response(Bun.file(fonts[path as keyof typeof fonts]), { headers: { "content-type": "font/woff2" } });
		if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "alpha", title: "Supplier review", body: "North and South delivered on time.", source: "Supplier/north", annotations: [] }] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "Supplier", displayName: "Supplier", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } }] });
		if (path.startsWith("/api/v2/ontologies/")) return Response.json({ data: [] });
		return new Response(`<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><style>${faces}</style><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
	},
});
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1171, height: 615 }, deviceScaleFactor: 1 });
	await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
	await page.evaluate(() => document.fonts.ready);
	const result = page.locator(".gx-br-result").first();
	await result.waitFor();
	await result.click({ button: "right" });
	const menu = page.locator(".gx-br-result-menu .bp6-menu");
	await menu.waitFor();
	await page.waitForTimeout(400);
	await mkdir(dirname(target), { recursive: true });
	await menu.screenshot({ path: target, animations: "disabled" });
	const box = await menu.boundingBox();
	console.log(JSON.stringify({ path: target, width: Math.round(box?.width ?? 0), height: Math.round(box?.height ?? 0) }));
} finally {
	await browser.close();
	server.stop(true);
}
