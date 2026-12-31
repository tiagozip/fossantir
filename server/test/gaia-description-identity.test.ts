import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("description close returns focus to the edited layer when names coincide", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const script = build.outputs.find(output => output.path.endsWith(".js"));
	const stylesheet = build.outputs.find(output => output.path.endsWith(".css"));
	if (!script || !stylesheet) throw new Error("Missing Gaia build outputs");
	const js = await script.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await stylesheet.text()}`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		page.setDefaultTimeout(90000);
		const errors: string[] = [];
		page.on("pageerror", (error) => { if (!error.message.includes("syntax error")) errors.push(error.message); });
		const saved: { layers?: { type: string; visible: boolean; locked?: boolean; name?: string; description?: string }[] }[] = [];
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			const method = route.request().method();
			if (url.pathname.startsWith("/gotham/api/v1/maps") && (method === "POST" || method === "PUT")) {
				const body = JSON.parse(route.request().postData() ?? "{}");
				saved.push(body);
				return route.fulfill({ json: { ...body, id: "m1", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } });
			}
			if (url.pathname === "/gotham/api/v1/maps/m2") return route.fulfill({ json: { id: "m2", title: "Locked ports", annotations: [], layers: [{ type: "airports", visible: true, name: "Harbors" }, { type: "ports", visible: true, locked: true, name: "Harbors", description: "Coastal freight terminals" }], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } });
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (url.pathname.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"), "utf8") });
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (url.pathname.endsWith("/objectTypes"))
				return route.fulfill({
					json: {
						data: [
							{ apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "code", titleProperty: "name", properties: {} },
							{ apiName: "ports", displayName: "Port", pluralDisplayName: "Ports", primaryKey: "code", titleProperty: "name", properties: {} },
						],
					},
				});
			if (url.pathname.endsWith("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "AMS", name: "Amsterdam", lat: 52.3, lon: 4.8 }] } });
			if (url.pathname.endsWith("/objects/ports")) return route.fulfill({ json: { data: [{ __apiName: "ports", __primaryKey: "LIS", name: "Lisbon", lat: 38.7, lon: -9.1 }] } });
			if (route.request().resourceType() === "script" || url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?map=m2", { timeout: 120000 });
		const trigger = page.locator(".gx-tree-row").filter({ has: page.getByRole("button", { name: "Hide Port", exact: true }) }).getByRole("button", { name: "More actions for Harbors", exact: true });
		await trigger.focus();
		await trigger.press("Enter");
		await page.getByRole("menuitem", { name: "Edit description", exact: true }).click();
		await page.getByRole("textbox", { name: "Description", exact: true }).fill("Updated terminals");
		await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).press("Enter");
		await page.getByRole("dialog").waitFor({ state: "detached" });
		expect(await trigger.evaluate(button => button === document.activeElement)).toBe(true);
		await trigger.press("Enter");
		await page.getByRole("menuitem", { name: "Edit description", exact: true }).click();
		const input = page.getByRole("textbox", { name: "Description", exact: true });
		expect(await input.inputValue()).toBe("Updated terminals");
		await input.fill("Discard this draft");
		await input.press("Escape");
		await page.getByRole("dialog").waitFor({ state: "detached" });
		expect(await trigger.evaluate(button => button === document.activeElement)).toBe(true);
		await trigger.press("Enter");
		await page.getByRole("menuitem", { name: "Edit description", exact: true }).click();
		expect(await input.inputValue()).toBe("Updated terminals");
		await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).press("Enter");
		await page.getByRole("dialog").waitFor({ state: "detached" });
		expect(await trigger.evaluate(button => button === document.activeElement)).toBe(true);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240000);
