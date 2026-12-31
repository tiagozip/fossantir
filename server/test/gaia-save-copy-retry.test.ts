import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("an unconfirmed Save as new map does not offer an unsafe retry", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" }, plugins: [{ name: "omit-map", setup(builder) {
		builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "map", namespace: "fixture" }));
		builder.onLoad({ filter: /^map$/, namespace: "fixture" }, () => ({ contents: "export const MapView = () => null;", loader: "js" }));
	} }] });
	expect(build.success).toBe(true);
	const js = await build.outputs.find(item => item.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing bundle");
	const writes: { method: string; path: string; body: Record<string, unknown> }[] = [];
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("**/*", async route => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div><script src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path.startsWith("/gotham/api/v1/maps") && ["POST", "PUT"].includes(request.method())) {
				writes.push({ method: request.method(), path, body: request.postDataJSON() });
				if (writes.length === 1) return route.fulfill({ status: 503, json: {} });
				return route.fulfill({ json: { ...writes.at(-1)?.body, id: "copy" } });
			}
			if (path === "/gotham/api/v1/maps/source") return route.fulfill({ json: { id: "source", title: "Original map", annotations: [] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?map=source", { waitUntil: "domcontentloaded" });
		await page.getByText("Annotations (0)", { exact: true }).waitFor();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save-as" })));
		const alert = page.getByRole("alert").filter({ hasText: "Could not confirm the map was saved." });
		await alert.waitFor();
		expect(await alert.getByRole("button", { name: "Retry" }).count()).toBe(0);
		await page.evaluate(() => { history.pushState({ duplicate: true }, "", location.href); dispatchEvent(new PopStateEvent("popstate")); });
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save-as" })));
		await page.waitForTimeout(100);
		expect(await alert.count()).toBe(1);
		expect(writes.map(write => [write.method, write.path])).toEqual([["POST", "/gotham/api/v1/maps"]]);
		expect(writes.map(write => write.body.title)).toEqual(["Original map copy"]);
		expect(new URL(page.url()).searchParams.get("map")).toBe("source");
	} finally { await browser.close(); }
}, 240_000);
