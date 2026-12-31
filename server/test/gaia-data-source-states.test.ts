import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect as expectBrowser } from "../../scripts/playwright-expect";

const root = join(import.meta.dir, "../..");

test("Data sources distinguishes pending, failed and successful empty object types", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find(output => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Gaia bundle");
	const css = ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css"].map(path => readFileSync(join(root, path), "utf8")).join("\n");
	const browser = await chromium.launch();
	let release = () => {};
	const gate = new Promise<void>(resolve => { release = resolve; });
	let typeRequests = 0;
	let objectRequests = 0;
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("http://localhost/**", async route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", defaults: { gaiaBasemap: "dark" }, apps: { gaia: { enabled: true } } } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "u1", username: "analyst", displayName: "Analyst" } });
			if (path.endsWith("/prefs")) return route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {} } });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") {
				typeRequests++;
				await gate;
				if (typeRequests === 1) return route.fulfill({ status: 503, json: {} });
				if (typeRequests === 2) return route.fulfill({ json: { data: [] } });
				return route.fulfill({ json: { data: [
					{ apiName: "reports", displayName: "Report", primaryKey: "id", properties: {} },
					{ apiName: "airports", displayName: "Airport", primaryKey: "code", properties: { location: { dataType: { type: "geopoint" } } } },
					{ apiName: "extra", displayName: "Extra", primaryKey: "id", properties: { location: { dataType: { type: "geopoint" } } } },
				] } });
			}
			if (path === "/api/v2/ontologies/fossantir/objects/extra") {
				objectRequests++;
				return route.fulfill({ status: 503, json: {} });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.route("**/*", route => route.request().url().startsWith("http://localhost/") ? route.fallback() : route.abort());
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.getByRole("tab", { name: "Data sources", exact: true }).click();
		const loading = page.getByRole("status").filter({ hasText: "Loading object types" });
		const empty = page.getByText("No object types with locations available.", { exact: true });
		await expectBrowser(loading).toBeVisible();
		await expectBrowser(empty).not.toBeVisible();
		release();
		const failure = page.getByRole("alert").filter({ hasText: "Map layers could not be loaded." });
		await expectBrowser(failure).toBeVisible();
		await expectBrowser(empty).not.toBeVisible();
		await expectBrowser(loading).not.toBeVisible();
		await failure.getByRole("button", { name: "Retry", exact: true }).click();
		await expectBrowser(empty).toBeVisible();
		await expectBrowser(failure).not.toBeVisible();
		expect(typeRequests).toBe(2);
		await expectBrowser(loading).not.toBeVisible();
		await page.getByRole("textbox", { name: "Search object types" }).fill("airport");
		await expectBrowser(page.getByText("No matching object types")).not.toBeVisible();
		await page.reload();
		await page.getByRole("tab", { name: "Data sources", exact: true }).click();
		await expectBrowser(page.getByRole("alert")).toContainText("Extra could not be loaded.");
		await expectBrowser(page.getByText("No object types with locations available.")).not.toBeVisible();
		await page.getByRole("textbox", { name: "Search object types" }).fill("extra");
		await expectBrowser(page.getByText("No matching object types")).not.toBeVisible();
		expect(objectRequests).toBeGreaterThanOrEqual(1);
	} finally {
		release();
		await browser.close();
	}
}, 240_000);
