import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const [outputDirectory] = process.argv.slice(2);
if (!outputDirectory) throw new Error("Usage: bun scripts/apps/capture-browser-frame.ts output-directory");
mkdirSync(outputDirectory);
const root = join(import.meta.dir, "../..");
const assets = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
if (!assets.success) throw new Error(assets.logs.map(String).join("\n"));
const fonts = {
	400: "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23",
	600: "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11",
	700: "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885",
};
const fontFaces = Object.keys(fonts).map((weight) => `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(/fonts/${weight})}`).join("");
const documents = Array.from({ length: 9 }, (_, index) => ({ id: `doc${index}`, title: `Supplier ${index}`, body: "Annual review", annotations: [] }));
const origin = "http://127.0.0.1:8916";
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1171, height: 647 }, deviceScaleFactor: 1 });
	await page.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		if (url.origin !== origin) return route.abort();
		const path = url.pathname;
		if (path === "/workspace/browser") return route.fulfill({ contentType: "text/html", body: `<html class="bp6-dark"><head><style>${fontFaces}</style><link rel="stylesheet" href="/core.css"><link rel="stylesheet" href="/main.css"></head><body class="bp6-dark"><div id="root"></div><script src="/main.js"></script></body></html>` });
		if (path === "/core.css") return route.fulfill({ path: join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		for (const [weight, hash] of Object.entries(fonts)) if (path === `/fonts/${weight}`) return route.fulfill({ contentType: "font/woff2", path: join(root, `bundles/frontend/${hash}.woff2`) });
		const asset = assets.outputs.find((output) => `/${output.path.split("/").at(-1)}` === path);
		if (asset) return route.fulfill({ contentType: asset.type, body: await asset.text() });
		if (path === "/gotham/api/v1/documents") return route.fulfill({ json: { data: documents } });
		if (path === "/api/v2/ontologies/fossantir/objects/Supplier/north") return route.fulfill({ json: { __apiName: "Supplier", __primaryKey: "north", name: "North supplier", description: "Delivered early" } });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto(`${origin}/workspace/browser?object=Supplier%2Fnorth`);
	await page.locator(".gx-br-objtitle").filter({ hasText: "North supplier" }).waitFor();
	await page.getByText("Showing 10 of 10 results", { exact: true }).waitFor();
	const loaded = await page.evaluate(async () => (await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 12px source-sans-pro`)))).every(([face]) => face?.status === "loaded"));
	if (!loaded) throw new Error("Browser frame capture requires all three Source Sans Pro font faces");
	await page.mouse.move(700, 1);
	const closed = await page.screenshot({ animations: "disabled" });
	await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
	await page.locator(".gx-br-bulk-menu").waitFor();
	await page.mouse.move(700, 1);
	const open = await page.screenshot({ animations: "disabled" });
	writeFileSync(join(outputDirectory, "closed.png"), closed, { flag: "wx" });
	writeFileSync(join(outputDirectory, "open.png"), open, { flag: "wx" });
} finally {
	await browser.close();
}
