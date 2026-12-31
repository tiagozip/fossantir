import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a late map save acknowledgment preserves a successful newer rename", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" }, plugins: [{ name: "omit-map", setup(builder) {
		builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "map", namespace: "fixture" }));
		builder.onLoad({ filter: /^map$/, namespace: "fixture" }, () => ({ contents: "export const MapView = () => null;", loader: "js" }));
	} }] });
	expect(build.success).toBe(true);
	const js = await build.outputs.find(item => item.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing bundle");
	let release: (() => void) | undefined;
	let arrived: (() => void) | undefined;
	let hold = true;
	const titles: unknown[] = [];
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("**/*", async route => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div><script src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path === "/compass/api/resources/source/name") return route.fulfill({ status: 204 });
			if (path === "/gotham/api/v1/maps/source") {
				if (request.method() === "PUT") {
					const body = request.postDataJSON();
					titles.push(body.title);
					if (hold) await new Promise<void>(resolve => { release = resolve; arrived?.(); });
					return route.fulfill({ json: { ...body, id: "source" } });
				}
				return route.fulfill({ json: { id: "source", title: "Original map", annotations: [] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?map=source", { waitUntil: "domcontentloaded" });
		await page.getByText("Annotations (0)", { exact: true }).waitFor();
		const pending = new Promise<void>(resolve => { arrived = resolve; });
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await pending;
		await page.locator(".gx-artifact-title").click();
		const title = page.getByRole("textbox", { name: "Title", exact: true });
		await title.fill("Renamed map");
		const renamed = page.waitForResponse(response => response.url().endsWith("/compass/api/resources/source/name"));
		await title.press("Enter");
		await renamed;
		await page.getByText("Renamed map", { exact: true }).waitFor();
		release?.();
		await page.waitForFunction(() => !document.body.textContent?.includes("Saving map"));
		expect(await page.locator(".gx-artifact-title").innerText()).toBe("Renamed map");
		hold = false;
		const saved = page.waitForResponse(response => response.url().endsWith("/gotham/api/v1/maps/source") && response.request().method() === "PUT");
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await saved;
		expect(titles).toEqual(["Original map", "Renamed map"]);
	} finally { release?.(); await browser.close(); }
}, 240_000);
