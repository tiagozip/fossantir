import { resolve } from "node:path";
import { chromium } from "playwright";

const [output, ...extra] = process.argv.slice(2);
if (!output || extra.length) throw new Error("Usage: bun scripts/dossier-frame-capture.ts <output.png>");

const root = resolve(import.meta.dir, "..");
const build = await Bun.build({
	entrypoints: [`${root}/web/gotham/main.tsx`],
	target: "browser",
	format: "iife",
	minify: true,
	define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
});
const script = build.outputs.find((asset) => asset.path.endsWith(".js"));
const styles = build.outputs.find((asset) => asset.path.endsWith(".css"));
if (!build.success || !script || !styles) throw new Error("The Gotham shell could not be built");
const blueprint = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
const font = Bun.file(`${root}/bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2`);
const semibold = Bun.file(`${root}/bundles/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2`);
if (!(await font.exists()) || !(await semibold.exists())) throw new Error("The bundled Source Sans Pro faces are required");
const css = `${blueprint}\n${await styles.text()}\n@font-face{font-family:source-sans-pro;src:url(/font.woff2);font-weight:400}@font-face{font-family:source-sans-pro;src:url(/semibold.woff2);font-weight:600}`;
const logo = (await Bun.file(`${root}/assets/logo-cat-bowtie.svg`).text()).replace(/<style>[\s\S]*?<\/style>/, "<style>.c{fill:#f6f7f9}.o{stroke:#f6f7f9}</style>");
const dossier = {
	id: "reference",
	title: "OPORD 22-02",
	objects: [],
	updatedAt: "2026-01-01T00:00:00Z",
	content: ["OP THUNDERSTRIKE", "SITUATION:", "MISSION:", "EXECUTION:", "SERVICE AND SUPPORT:", "COMMAND AND SIGNAL:"].map((text, index) => ({ type: index === 0 ? "h1" : "h2", spans: [{ text }] })),
};
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/font.woff2") return new Response(font, { headers: { "content-type": "font/woff2" } });
		if (path === "/semibold.woff2") return new Response(semibold, { headers: { "content-type": "font/woff2" } });
		if (path === "/fossantir/api/settings/logo.svg") return new Response(logo, { headers: { "content-type": "image/svg+xml" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
		if (path === "/gotham/api/users/me") return Response.json({ id: "u1", username: "admin", displayName: "Admin", initials: "A", isAdmin: true });
		if (path.endsWith("/prefs")) return Response.json({ stars: [] });
		if (path === "/gotham/api/v1/dossiers/reference") return Response.json(dossier);
		if (path === "/workspace/dossier") {
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		}
		return Response.json({ data: [] });
	},
});
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
	browser = await chromium.launch();
	const page = await browser.newPage({ viewport: { width: 1165, height: 701 }, deviceScaleFactor: 1, timezoneId: "UTC", locale: "en-US" });
	await page.goto(new URL("/workspace/dossier?dossier=reference", server.url).href);
	await page.getByLabel("Dossier text").locator("h2").first().click();
	await page.mouse.move(1000, 650);
	await page.locator('[aria-current="location"]').filter({ hasText: "SITUATION:" }).waitFor();
	await page.locator(".gx-bar-search").waitFor();
	await page.locator(".gx-bar-account").waitFor();
	for (const name of ["File", "View", "Navigate", "Support"]) {
		await page.getByRole("navigation", { name: "Menu" }).getByRole("button", { name, exact: true }).waitFor();
	}
	await page.locator(".gx-bar-search").getByRole("textbox", { name: "Search", exact: true }).waitFor();
	await page.evaluate(async () => {
		await document.fonts.ready;
		const bar = document.querySelector(".gx-bar")?.getBoundingClientRect();
		const toolbar = document.querySelector(".gx-ds-toolbar")?.getBoundingClientRect();
		if (bar?.width !== 1165 || bar.height !== 27 || toolbar?.y !== 27 || toolbar.height !== 37) throw new Error("The full Dossier frame did not mount at its native dimensions");
		const logo = document.querySelector<HTMLImageElement>(".gx-bar-logo .gx-logo");
		if (!logo?.complete || logo.naturalWidth === 0) throw new Error("The launcher logo did not load");
	});
	await page.screenshot({ path: output, caret: "hide" });
} finally {
	await browser?.close();
	await server.stop(true);
}
