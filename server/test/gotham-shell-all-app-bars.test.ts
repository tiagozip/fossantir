import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";
import { gothamPaths } from "../../web/gotham/paths";

const root = join(import.meta.dir, "../..");
const paths = Object.values(gothamPaths);

test("all app bars keep the launcher, search and account reachable", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("missing build");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	const fontNames = ["63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23", "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11", "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"];
	const hasFonts = (await Promise.all(fontNames.map((name) => Bun.file(join(root, "bundles/frontend", `${name}.woff2`)).exists()))).every(Boolean);
	const fontCss = hasFonts ? fontNames.map((name, i) => `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${[400, 600, 700][i]};src:url(/fonts/${name}.woff2) format("woff2")}`).join("\n") : "";
	if (!hasFonts) console.log("all-app bar frame fixture: optional corpus fonts absent; testing fallback typography");
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path === "/app.css") return new Response(`${fontCss}\n${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css" } });
		if (hasFonts && fontNames.some((name) => path === `/fonts/${name}.woff2`)) return new Response(Bun.file(join(root, "bundles/frontend", path.slice("/fonts/".length))), { headers: { "content-type": "font/woff2" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: { gaiaBasemap: "dark", gaiaMode: "2d" } });
		if (path.endsWith("/prefs") || path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 360 } });
		await page.goto(`${server.url}workspace/${gothamPaths.graph}`);
		const navigate = async (path: string) => {
			await page.evaluate((path) => {
				history.pushState({}, "", `/workspace/${path}`);
				dispatchEvent(new PopStateEvent("popstate"));
			}, path);
			const app = Object.entries(gothamPaths).find(([, value]) => value === path)?.[0];
			await page.locator(`.gx-bar-${app}`).waitFor();
		};
		for (const path of paths) {
			await navigate(path);
			if (hasFonts) await page.evaluate(() => Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`))));
			const result = await page.locator(".gx-bar").evaluate((bar) => {
				bar.scrollLeft = 0;
				const launcher = bar.querySelector('[aria-label="Open applications"]')?.getBoundingClientRect().toJSON();
				bar.scrollLeft = bar.scrollWidth;
				const search = bar.querySelector(".gx-bar-search")?.getBoundingClientRect().toJSON();
				const account = bar.querySelector('[aria-label="Account"]')?.getBoundingClientRect().toJSON();
				return { overflow: getComputedStyle(bar).overflowX, height: bar.getBoundingClientRect().height, launcher, search, account, doc: document.documentElement.scrollWidth };
			});
			expect(result.doc, path).toBeLessThanOrEqual(320);
			expect(result.overflow, path).toBe("auto");
			expect(result.height, path).toBe(32);
			for (const target of [result.launcher, result.search, result.account]) {
				expect(target?.width ?? 0, path).toBeGreaterThan(0);
				expect(target?.x ?? -1, path).toBeGreaterThanOrEqual(0);
				expect(target?.right ?? 999, path).toBeLessThanOrEqual(321);
			}
		}
		for (const width of [721, 800, 960, 961, 980, 1024, 1101]) {
			await page.setViewportSize({ width, height: 400 });
			for (const path of paths) {
				await navigate(path);
				if (hasFonts) await page.evaluate(() => Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`))));
				const frame = await page.locator(".gx-bar").evaluate((bar) => {
					const search = bar.querySelector(".gx-bar-search")?.getBoundingClientRect();
					const account = bar.querySelector('[aria-label="Account"]')?.getBoundingClientRect();
					return { right: search?.right ?? Number.POSITIVE_INFINITY, accountLeft: account?.left ?? -1, accountRight: account?.right ?? Number.POSITIVE_INFINITY, accountWidth: account?.width ?? 0, scroll: bar.scrollWidth, client: bar.clientWidth, searchWidth: search?.width ?? 0, documentWidth: document.documentElement.scrollWidth };
				});
				expect(frame.searchWidth, `${path} ${width}px`).toBe(path === gothamPaths.gaia || path === gothamPaths.chat ? 120 : 140);
				expect(frame.right, `${path} ${width}px`).toBeLessThanOrEqual(width);
				expect(frame.accountLeft, `${path} ${width}px`).toBeGreaterThanOrEqual(frame.right);
				expect(frame.accountWidth, `${path} ${width}px`).toBeGreaterThan(0);
				expect(frame.accountRight, `${path} ${width}px`).toBeLessThanOrEqual(width);
				expect(frame.scroll, `${path} ${width}px`).toBeLessThanOrEqual(frame.client);
				expect(frame.documentWidth, `${path} ${width}px`).toBeLessThanOrEqual(width);
				if (path === gothamPaths.explorer) {
					const strip = page.locator(".gx-bar-menus");
					const bounds = await strip.boundingBox();
					if (!bounds) throw new Error("Missing Explorer menu strip");
					if (await strip.evaluate((nav) => nav.scrollWidth > nav.clientWidth)) {
						await page.mouse.move(bounds.x + bounds.width / 2, 15);
						await page.mouse.wheel(5000, 0);
						await page.waitForFunction(() => (document.querySelector(".gx-bar-menus")?.scrollLeft ?? 0) > 0);
					}
					const last = await page.getByRole("button", { name: "Help", exact: true }).boundingBox();
					if (!last) throw new Error("Missing Explorer Help menu");
					expect(last.x, `${width}px`).toBeGreaterThanOrEqual(bounds.x);
					expect(last.x + last.width, `${width}px`).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
				}
			}
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 480_000);
