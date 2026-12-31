import { beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");
let js = "";
let css = "";

beforeAll(async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const outJs = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!outJs || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	js = outJs;
	css = `${blueprint}\n${own}`;
}, 120_000);

test("fragment-only Back during a pending artifact GET reuses the in-flight load while cross-file Back and Retry reload cleanly", async () => {
	let twoGets = 0;
	let threeGets = 0;
	let fourGets = 0;
	const twoStarted = Promise.withResolvers<void>();
	const releaseTwo = Promise.withResolvers<void>();
	const threeStarted = Promise.withResolvers<void>();
	const releaseThree = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === "/gotham/api/v1/boards/one") return Response.json({ id: "one", name: "Board one", stages: ["Intake"], cards: [] });
			if (path === "/gotham/api/v1/boards/two") {
				twoGets++;
				twoStarted.resolve();
				if (twoGets === 1) await releaseTwo.promise;
				else await new Promise(() => undefined);
				return Response.json({ id: "two", name: "Board two", stages: ["Intake"], cards: [{ id: "other", title: "Other case", stage: "Intake" }] });
			}
			if (path === "/gotham/api/v1/boards/three") {
				threeGets++;
				if (threeGets === 1) {
					threeStarted.resolve();
					await releaseThree.promise;
				}
				return Response.json({ id: "three", name: "Board three", stages: ["Intake"], cards: [] });
			}
			if (path === "/gotham/api/v1/boards/four") {
				fourGets++;
				if (fourGets === 1) return new Response("unavailable", { status: 503 });
				return Response.json({ id: "four", name: "Board four", stages: ["Intake"], cards: [] });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/compass/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/targetWorkbench?board=one`);
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Board one");

		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/targetWorkbench?board=two&card=other&keep=1#base");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await twoStarted.promise;
		await page.evaluate(() => history.pushState(null, "", "/workspace/targetWorkbench?board=two&card=other&keep=1#extra"));
		await page.goBack();
		await page.waitForFunction(() => location.hash === "#base");
		await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
		expect(twoGets).toBe(1);

		releaseTwo.resolve();
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Board two", undefined, { timeout: 5_000 });
		expect(twoGets).toBe(1);

		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/targetWorkbench?board=three");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await threeStarted.promise;
		await page.goBack();
		await page.waitForFunction(() => new URLSearchParams(location.search).get("board") === "two");
		releaseThree.resolve();
		await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
		expect(await page.locator(".gx-artifact-title").textContent()).toBe("Board two");

		await page.goForward();
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Board three", undefined, { timeout: 5_000 });
		expect(threeGets).toBe(2);

		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/targetWorkbench?board=four");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Board four", undefined, { timeout: 5_000 });
		expect(fourGets).toBe(2);
	} finally {
		releaseTwo.resolve();
		releaseThree.resolve();
		await browser.close();
		server.stop(true);
	}
}, 60_000);
