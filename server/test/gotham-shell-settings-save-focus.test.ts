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

test("Gotham settings disables Discard while saving, restores Save focus after failure, and keeps focus after Save or Discard", async () => {
	let puts = 0;
	let current = {
		product: "gotham",
		admin: true,
		apps: { gaia: { enabled: true }, graph: { enabled: true }, chat: { enabled: true } },
		defaults: { gaiaBasemap: "imagery", gaiaMode: "2d", workbenchStages: ["Intake", "Review"] },
	};
	const putStarted = Promise.withResolvers<void>();
	const releasePut = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") {
				if (request.method === "PUT") {
					puts++;
					if (puts === 1) {
						putStarted.resolve();
						await releasePut.promise;
						return new Response("unavailable", { status: 503 });
					}
					const body = (await request.json()) as { apps: typeof current.apps; defaults: typeof current.defaults };
					current = { ...current, apps: body.apps, defaults: body.defaults };
				}
				return Response.json(current);
			}
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/gotham-settings`);
		const graphSwitch = page.getByRole("checkbox", { name: "Graph", exact: true });
		await graphSwitch.waitFor();
		await graphSwitch.focus();
		await page.keyboard.press("Space");

		const discard = page.getByRole("button", { name: "Discard changes", exact: true });
		const save = page.getByRole("button", { name: "Save changes", exact: true });
		await save.focus();
		await page.keyboard.press("Enter");
		await putStarted.promise;
		expect(await discard.isDisabled()).toBe(true);

		const failed = page.waitForResponse((response) => response.url().endsWith("/gotham/api/settings") && response.status() === 503);
		releasePut.resolve();
		await (await failed).finished();
		await page.getByText("Couldn't save settings.").waitFor();
		expect(await save.isDisabled()).toBe(false);
		expect(await save.evaluate((el) => document.activeElement === el)).toBe(true);

		await page.keyboard.press("Enter");
		await page.getByText("Settings saved.").waitFor();
		expect(puts).toBe(2);
		expect(await page.evaluate(() => document.activeElement !== document.body && !!document.activeElement?.closest(".gx-settings"))).toBe(true);

		await graphSwitch.focus();
		await page.keyboard.press("Space");
		await discard.focus();
		await page.keyboard.press("Enter");
		expect(await discard.isDisabled()).toBe(true);
		expect(await page.evaluate(() => document.activeElement !== document.body && !!document.activeElement?.closest(".gx-settings"))).toBe(true);
	} finally {
		releasePut.resolve();
		await browser.close();
		server.stop(true);
	}
}, 60_000);
