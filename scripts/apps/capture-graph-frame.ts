import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const [output] = process.argv.slice(2);
if (!output) throw new Error("Usage: bun scripts/apps/capture-graph-frame.ts output-directory");

const root = join(import.meta.dir, "../..");
const fonts = [
	[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
	[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
	[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
] as const;
const fontPaths = new Map(fonts.map(([weight, hash]) => [`/fonts/${weight}.woff2`, join(root, `bundles/frontend/${hash}.woff2`)]));
for (const path of fontPaths.values()) if (!(await Bun.file(path).exists())) throw new Error(`Missing local font asset: ${path}`);
await mkdir(output);

const bundle = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
const js = await bundle.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
const own = await bundle.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
if (!bundle.success || !js || !own) throw new Error(`Missing production Graph assets\n${bundle.logs.join("\n")}`);
const fontCss = fonts.map(([weight]) => `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(/fonts/${weight}.woff2) format("woff2")}`).join("\n");
const vendor = await Promise.all([
	"@blueprintjs/core/lib/css/blueprint.css",
	"@blueprintjs/select/lib/css/blueprint-select.css",
	"maplibre-gl/dist/maplibre-gl.css",
].map((path) => Bun.file(join(root, "node_modules", path)).text()));
const css = [fontCss, ...vendor, own].join("\n");
const origin = "http://127.0.0.1:8904";
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1157, height: 648 }, deviceScaleFactor: 1, serviceWorkers: "block" });
	await page.route("**/*", (route) => {
		const { origin: requestOrigin, pathname } = new URL(route.request().url());
		if (requestOrigin !== origin) return route.abort();
		if (pathname === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
		if (pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css });
		if (pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: js });
		const font = fontPaths.get(pathname);
		if (font) return route.fulfill({ contentType: "font/woff2", path: font });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto(`${origin}/workspace/graph`);
	await page.locator(".gg-panel").waitFor();
	const loaded = await page.evaluate(async () => (await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 12px source-sans-pro`)))).every(([face]) => face?.status === "loaded"));
	if (!loaded) throw new Error("Graph frame capture requires all three local Source Sans Pro weights");
	const histogram = await page.screenshot({ animations: "disabled" });
	await page.setViewportSize({ width: 1139, height: 648 });
	await page.getByRole("button", { name: "Close helper" }).click();
	await page.getByRole("button", { name: "Timeline", exact: true }).click();
	await page.locator(".gg-timeline-drawer").waitFor();
	await page.mouse.move(0, 0);
	const timeline = await page.screenshot({ animations: "disabled", clip: { x: 0, y: 290, width: 1139, height: 358 } });
	await writeFile(join(output, "histogram.png"), histogram, { flag: "wx" });
	await writeFile(join(output, "timeline.png"), timeline, { flag: "wx" });
} finally {
	await browser.close();
}
