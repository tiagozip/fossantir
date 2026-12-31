import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("opening a different saved map dismisses the previous annotation undo", async () => {
	const build = await Bun.build({
		entrypoints: [join(root, "web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
		plugins: [{ name: "omit-basemap", setup(builder) {
			builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "canvas", namespace: "fixture" }));
			builder.onLoad({ filter: /^canvas$/, namespace: "fixture" }, () => ({ contents: "export const MapView = () => null;", loader: "js" }));
		} }],
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find(item => item.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing browser bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("**/*", route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path.startsWith("/gotham/api/v1/maps/")) {
				const id = path.split("/").at(-1);
				return route.fulfill({ json: { id, title: id, annotations: [{ id, kind: "point", coords: [[0, 0]], label: `${id} point`, color: "orange" }] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?map=first", { waitUntil: "domcontentloaded" });
		await page.getByRole("button", { name: "Expand annotations" }).click();
		await page.clock.install({ time: new Date("2026-01-10T00:00:00Z") });
		await page.clock.pauseAt(new Date("2026-01-11T00:00:00Z"));
		await page.getByRole("button", { name: "Delete first point" }).click();
		const undo = page.getByRole("button", { name: "Undo", exact: true });
		await undo.hover();
		await undo.focus();
		await page.mouse.move(0, 0);
		await page.clock.runFor(8001);
		expect(await undo.count()).toBe(1);
		await page.evaluate(() => {
			history.pushState(null, "", "?map=second");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("button", { name: "Zoom to second point" }).waitFor();
		expect(await undo.count()).toBe(0);
		expect(await page.getByRole("button", { name: "Zoom to first point" }).count()).toBe(0);
		await page.getByRole("button", { name: "Delete second point" }).click();
		await undo.focus();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.getByRole("button", { name: "Discard changes", exact: true }).click();
		expect(await undo.count()).toBe(0);
		expect(new URL(page.url()).searchParams.has("map")).toBe(false);
		await page.evaluate(() => {
			history.pushState(null, "", "?object=places%2FParis&mode=map#place");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		expect(new URL(page.url()).search).toBe("?mode=map");
		expect(new URL(page.url()).hash).toBe("#place");
	} finally {
		await browser.close();
	}
}, 240_000);
