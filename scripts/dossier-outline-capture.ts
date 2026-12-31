import { resolve } from "node:path";
import { chromium } from "playwright";

const [output, outlineStylesheet, ...extra] = process.argv.slice(2);
if (!output || extra.length) throw new Error("Usage: bun scripts/dossier-outline-capture.ts <output.png> [dossier.css]");

const root = resolve(import.meta.dir, "..");
const build = await Bun.build({ entrypoints: [`${root}/server/test/fixtures/dossier-states.tsx`], target: "browser" });
if (!build.success) throw new Error(build.logs.map(String).join("\n"));
const stylesheets = ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", outlineStylesheet ? resolve(outlineStylesheet) : `${root}/web/gotham/dossier.css`, "web/gotham/dossier-frame.css"];
const css = (await Promise.all(stylesheets.map((path) => Bun.file(resolve(root, path)).text()))).join("\n");
const font = Bun.file(`${root}/bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2`);
const semiboldFont = Bun.file(`${root}/bundles/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2`);
if (!(await font.exists()) || !(await semiboldFont.exists())) throw new Error("The bundled Source Sans Pro regular and semibold faces are required");
const dossier = {
	id: "reference",
	title: "OPORD 22-02",
	content: ["OP THUNDERSTRIKE", "SITUATION:", "MISSION:", "EXECUTION:", "SERVICE AND SUPPORT:", "COMMAND AND SIGNAL:"].map((text, index) => ({ type: index === 0 ? "h1" : "h2", spans: [{ text }] })),
};
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(build.outputs[0], { headers: { "content-type": "application/javascript" } });
		if (path === "/semibold.woff2") return new Response(semiboldFont, { headers: { "content-type": "font/woff2" } });
		if (path === "/font.woff2") return new Response(font, { headers: { "content-type": "font/woff2" } });
		if (path === "/app.css") return new Response(`${css}\n@font-face{font-family:source-sans-pro;src:url(/font.woff2);font-weight:400}@font-face{font-family:source-sans-pro;src:url(/semibold.woff2);font-weight:600}#root{height:100vh;padding-top:27px}`, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/dossiers/reference") return Response.json(dossier);
		if (path === "/workspace/dossier") return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		return Response.json({ data: [] });
	},
});
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
	browser = await chromium.launch();
	const page = await browser.newPage({ viewport: { width: 1165, height: 701 }, deviceScaleFactor: 1 });
	await page.goto(new URL("/workspace/dossier?dossier=reference", server.url).href);
	await page.getByLabel("Dossier text").locator("h2").first().click();
	await page.mouse.move(1000, 650);
	await page.locator('[aria-current="location"]').filter({ hasText: "SITUATION:" }).waitFor();
	await page.evaluate(async () => {
		const [face] = await document.fonts.load("12px source-sans-pro", "SITUATION:");
		const [semibold] = await document.fonts.load("600 13.25px source-sans-pro", "OPORD 22-02");
		if (face?.status !== "loaded" || semibold?.status !== "loaded") throw new Error("Source Sans Pro did not load");
	});
	await page.screenshot({ path: output, caret: "hide" });
} finally {
	await browser?.close();
	await server.stop(true);
}
