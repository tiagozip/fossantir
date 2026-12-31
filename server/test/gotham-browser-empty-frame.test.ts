import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Browser } from "playwright";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
let browser: Browser;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div style="height:32px"></div><div id="root" style="height:calc(100% - 32px)"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	server?.stop(true);
});

for (const failed of [false, true]) {
	for (const height of [647, 240, 200, 160]) {
		test(`keeps ${failed ? "failed" : "empty"} reader recovery reachable at height ${height}`, async () => {
			const page = await browser.newPage({ viewport: { width: height === 647 ? 1171 : 320, height } });
			try {
				let reads = 0;
				await page.route((url) => url.pathname === "/gotham/api/v1/documents", (route) => {
					reads++;
					return failed ? route.fulfill({ status: 503, body: "Unavailable" }) : route.fulfill({ json: { data: [] } });
				});
				await page.route((url) => url.pathname === "/api/v2/ontologies/fossantir/objectTypes", (route) => route.fulfill({ json: { data: [] } }));
				await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
				await page.locator(".gx-br-cols").evaluate((element) => { element.scrollLeft = element.scrollWidth; });
				const state = page.locator(".gx-br-view > .bp6-non-ideal-state");
				const action = state.getByRole("button", { name: failed ? "Retry" : "New document", exact: true });
				await action.waitFor({ timeout: 4000 });
				await state.evaluate((element) => { element.scrollTop = 0; });
				expect(await state.evaluate((element) => {
					const first = element.firstElementChild;
					if (!first) throw new Error("Missing state content");
					return first.getBoundingClientRect().top >= element.getBoundingClientRect().top;
				})).toBe(true);
				await action.focus();
				expect(await action.evaluate((element) => {
					const bounds = element.getBoundingClientRect();
					return bounds.top >= 64 && bounds.bottom <= innerHeight;
				})).toBe(true);
				expect(await page.locator(".gx-br-cols").evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
				await action.click();
				if (failed) await page.waitForFunction(() => document.querySelector(".gx-br-view .bp6-non-ideal-state button")?.textContent === "Retry");
				else await page.getByRole("dialog").waitFor();
				expect(failed ? reads : await page.getByRole("dialog").count()).toBe(failed ? 2 : 1);
			} finally {
				await page.close();
			}
		});
	}
}
