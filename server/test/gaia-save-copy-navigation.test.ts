import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a late save-as response does not replace a newer map navigation", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" }, plugins: [{ name: "omit-map", setup(builder) {
		builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "map", namespace: "fixture" }));
		builder.onLoad({ filter: /^map$/, namespace: "fixture" }, () => ({ contents: "export const MapView = () => null;", loader: "js" }));
	} }] });
	expect(build.success).toBe(true);
	const js = await build.outputs.find(item => item.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing bundle");
	let releaseSave: (() => void) | undefined;
	let releaseOpen: (() => void) | undefined;
	let saveArrived: (() => void) | undefined;
	let openArrived: (() => void) | undefined;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("**/*", async route => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div><script src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path === "/gotham/api/v1/maps" && request.method() === "POST") {
				const body = request.postDataJSON();
				await new Promise<void>(resolve => { releaseSave = resolve; saveArrived?.(); });
				return route.fulfill({ json: { ...body, id: "copy" } });
			}
			if (path === "/gotham/api/v1/maps/source") return route.fulfill({ json: { id: "source", title: "Original map", annotations: [] } });
			if (path === "/gotham/api/v1/maps/target") {
				await new Promise<void>(resolve => { releaseOpen = resolve; openArrived?.(); });
				return route.fulfill({ json: { id: "target", title: "Target map", annotations: [] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?map=source", { waitUntil: "domcontentloaded" });
		await page.getByText("Annotations (0)", { exact: true }).waitFor();
		const saveRequest = new Promise<void>(resolve => { saveArrived = resolve; });
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save-as" })));
		await saveRequest;
		const openRequest = new Promise<void>(resolve => { openArrived = resolve; });
		await page.evaluate(() => { history.pushState(null, "", "?map=target#section"); dispatchEvent(new PopStateEvent("popstate")); });
		await openRequest;
		const response = page.waitForResponse(item => item.url().endsWith("/gotham/api/v1/maps") && item.request().method() === "POST");
		releaseSave?.();
		await response;
		await page.waitForFunction(() => !document.body.textContent?.includes("Saving map"));
		expect(new URL(page.url()).searchParams.get("map")).toBe("target");
		expect(new URL(page.url()).hash).toBe("#section");
		releaseOpen?.();
		await page.getByText("Target map", { exact: true }).waitFor();
		expect(new URL(page.url()).searchParams.get("map")).toBe("target");
		const secondSave = new Promise<void>(resolve => { saveArrived = resolve; });
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save-as" })));
		await secondSave;
		await page.evaluate(() => { history.pushState({ second: true }, "", location.href); dispatchEvent(new PopStateEvent("popstate")); });
		const sameResponse = page.waitForResponse(item => item.url().endsWith("/gotham/api/v1/maps") && item.request().method() === "POST");
		releaseSave?.();
		await sameResponse;
		await page.waitForFunction(() => !document.body.textContent?.includes("Saving map"));
		expect(new URL(page.url()).searchParams.get("map")).toBe("target");
		expect(await page.evaluate(() => history.state.second)).toBe(true);
	} finally { releaseSave?.(); releaseOpen?.(); await browser.close(); }
}, 240_000);
