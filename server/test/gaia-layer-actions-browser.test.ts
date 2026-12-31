import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("layer actions menu centers the map on a layer and isolates it", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await build.outputs.find((output) => output.path.endsWith(".css"))!.text()}`;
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
			if (url.pathname === "/gotham/api/v1/maps/m2") return route.fulfill({ json: { id: "m2", title: "Locked ports", annotations: [], layers: [{ type: "airports", visible: true }, { type: "ports", visible: true, locked: true, name: "Harbors", description: "Coastal freight terminals" }], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } });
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
		await page.goto("http://localhost/workspace/gaiaHomeApp", { timeout: 120000 });
		await page.locator(".gx-map-area").waitFor({ timeout: 120000 });
		await page.getByRole("button", { name: "More actions for Ports", exact: true }).waitFor().catch(async (error) => {
			throw new Error(`${error}\n${(await page.locator(".gx-left").innerText().catch(() => "")).slice(0, 800)}\n${errors.join("\n")}`);
		});
		await page.getByRole("button", { name: "Show Airport", exact: true }).click();
		await page.getByRole("button", { name: "Show Port", exact: true }).click();
		await expect_markers(page, 2);

		const trigger = page.locator(".gx-tree-row", { has: page.getByRole("button", { name: "Hide Port", exact: true }) }).getByRole("button", { name: /^More actions for / });
		await trigger.click();
		const menu = page.getByRole("menu", { name: "Layer actions" });
		await menu.waitFor();
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		await menu.getByRole("menuitem", { name: "Center map on layer" }).click();
		await menu.waitFor({ state: "detached" });
		await page.waitForFunction(() => {
			const area = document.querySelector(".gx-map-area")?.getBoundingClientRect();
			const markers = [...document.querySelectorAll(".gx-marker")].map((node) => node.getBoundingClientRect());
			if (!area || markers.length !== 1) return false;
			const cx = area.left + area.width / 2;
			const cy = area.top + area.height / 2;
			return markers.some((m) => Math.abs(m.left + m.width / 2 - cx) < 30 && Math.abs(m.top + m.height / 2 - cy) < 30);
		}, undefined, { timeout: 60000 });

		const marker = await page.locator(".gx-marker").first().boundingBox();
		if (!marker) throw new Error("Centered marker has no bounds");
		const center = { x: marker.x + marker.width / 2, y: marker.y + marker.height / 2 };
		await trigger.click();
		await page.getByRole("menu", { name: "Layer actions" }).getByRole("menuitem", { name: "Lock layer" }).click();
		await page.getByRole("menu", { name: "Layer actions" }).waitFor({ state: "detached" });
		const unlock = page.getByRole("button", { name: "Unlock Port", exact: true });
		await unlock.waitFor();
		await trigger.click();
		await page.getByRole("menu", { name: "Layer actions" }).getByRole("menuitem", { name: "Rename" }).click();
		await page.getByRole("menu", { name: "Layer actions" }).waitFor({ state: "detached" });
		const nameInput = page.getByRole("textbox", { name: "Layer name for Port" });
		await nameInput.waitFor();
		await page.keyboard.type("Not saved");
		await page.keyboard.press("Escape");
		await nameInput.waitFor({ state: "detached" });
		await page.locator(".gx-tree-label[title=\"Ports (1)\"]").waitFor();
		await trigger.click();
		await page.getByRole("menu", { name: "Layer actions" }).getByRole("menuitem", { name: "Rename" }).click();
		await page.getByRole("menu", { name: "Layer actions" }).waitFor({ state: "detached" });
		await nameInput.fill("Harbors");
		await page.keyboard.press("Enter");
		await page.locator(".gx-tree-label", { hasText: "Harbors" }).waitFor();
		await page.getByRole("button", { name: "More actions for Harbors", exact: true }).waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More actions for Harbors");
		await trigger.click();
		await menu.getByRole("menuitem", { name: "Add description", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Add description", exact: true });
		await dialog.waitFor();
		const description = page.getByRole("textbox", { name: "Description", exact: true });
		await description.fill("Discarded description");
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More actions for Harbors");
		await trigger.click();
		await menu.getByRole("menuitem", { name: "Add description", exact: true }).click();
		await description.waitFor();
		expect(await description.inputValue()).toBe("");
		await description.fill("  Coastal freight terminals  ");
		await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
		await page.getByRole("dialog").waitFor({ state: "detached" });
		expect(await page.locator(".gx-tree-label", { hasText: "Harbors" }).getAttribute("title")).toBe("Harbors (1)\nCoastal freight terminals");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More actions for Harbors");
		await page.keyboard.press("Control+s");
		for (let i = 0; i < 120 && !saved.length; i++) await page.waitForTimeout(500);
		expect(saved[0]?.layers?.find((layer) => layer.type === "ports")).toEqual({ type: "ports", visible: true, locked: true, name: "Harbors", description: "Coastal freight terminals" });
		expect(saved[0]?.layers?.find((layer) => layer.type === "airports")?.locked).toBeUndefined();
		await page.mouse.click(center.x, center.y);
		await page.waitForTimeout(1000);
		expect(await page.locator(".gx-sel-title").count()).toBe(0);
		await trigger.click();
		await page.getByRole("menu", { name: "Layer actions" }).getByRole("menuitem", { name: "Unlock layer" }).waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("menu", { name: "Layer actions" }).waitFor({ state: "detached" });
		await unlock.click();
		await unlock.waitFor({ state: "detached" });
		await page.mouse.click(center.x, center.y);
		await page.locator(".gx-sel-title", { hasText: "Lisbon" }).waitFor();

		await trigger.click();
		await page.getByRole("menu", { name: "Layer actions" }).getByRole("menuitem", { name: "Show this layer only" }).click();
		await page.getByRole("menu", { name: "Layer actions" }).waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Show Airport", exact: true }).waitFor();
		await page.getByRole("button", { name: "Hide Port", exact: true }).waitFor();
		await expect_markers(page, 1);

		await page.getByRole("button", { name: "More actions for Airports", exact: true }).focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menu", { name: "Layer actions" }).waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("menu", { name: "Layer actions" }).waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More actions for Airports");

		await page.goto("http://localhost/workspace/gaiaHomeApp?map=m2", { timeout: 120000 });
		await page.getByRole("button", { name: "Unlock Port", exact: true }).waitFor();
		await page.locator(".gx-tree-label", { hasText: "Harbors" }).waitFor();
		await trigger.click();
		await menu.getByRole("menuitem", { name: "Edit description", exact: true }).click();
		await description.waitFor();
		expect(await description.inputValue()).toBe("Coastal freight terminals");
		await description.fill("");
		await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
		await page.getByRole("dialog").waitFor({ state: "detached" });
		await trigger.click();
		await menu.getByRole("menuitem", { name: "Add description", exact: true }).waitFor();
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "detached" });
		expect(await page.getByRole("button", { name: "Unlock Airport", exact: true }).count()).toBe(0);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 900000);

const expect_markers = async (page: import("playwright").Page, count: number) => {
	await page.waitForFunction((n) => document.querySelectorAll(".gx-marker").length === n, count, { timeout: 60000 });
};
