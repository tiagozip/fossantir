import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect as check } from "../../scripts/playwright-expect";

const root = join(import.meta.dir, "../..");

test("comments load Retry retains focus and announces pending recovery", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const script = build.outputs.find(output => output.path.endsWith(".js"));
	const style = build.outputs.find(output => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing build outputs");
	const js = await script.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await style.text()}`;
	let reads = 0;
	let release: (() => void) | undefined;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		await page.route("**/*", async route => {
			const url = new URL(route.request().url());
			if (url.origin !== "http://localhost") return route.abort();
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (url.pathname.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"), "utf8") });
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "u1", username: "me", displayName: "Me" } });
			if (url.pathname === "/gotham/api/v1/maps/m1") return route.fulfill({ json: { id: "m1", title: "Mock map" } });
			if (url.pathname.startsWith("/comments/api/") && route.request().method() === "GET") {
				const attempt = ++reads;
				if (attempt > 1) await new Promise<void>(resolve => { release = resolve; });
				return attempt < 3 ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { comments: [] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?map=m1");
		await page.getByRole("button", { name: "Comments", exact: true }).click();
		const pane = page.getByRole("complementary", { name: "Comments" });
		const error = pane.getByRole("alert");
		await check(error).toContainText("Comments could not be loaded.");
		const input = pane.getByRole("textbox", { name: "Add a comment" });
		await error.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		expect(await input.evaluate(el => el === document.activeElement)).toBe(true);
		await check(pane.getByRole("status")).toContainText("Loading comments");
		expect(reads).toBe(2);
		release?.();
		await check(error).toContainText("Comments could not be loaded.");
		expect(await input.evaluate(el => el === document.activeElement)).toBe(true);
		await error.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		await check(pane.getByRole("status")).toContainText("Loading comments");
		await input.fill("retain draft");
		expect(reads).toBe(3);
		release?.();
		await check(pane.getByText("No comments yet.")).toBeVisible();
		expect(await input.evaluate(el => el === document.activeElement)).toBe(true);
		expect(await input.inputValue()).toBe("retain draft");
	} finally {
		release?.();
		await browser.close();
	}
}, 240_000);
