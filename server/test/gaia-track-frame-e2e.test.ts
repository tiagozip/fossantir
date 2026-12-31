import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
const feed = Bun.serve({
	port: 0,
	fetch: () => new Response(["id,name,type,route,lat,lon", "1,Van 1,Delivery van,North,50.01,6.01", "2,Van 2,Delivery van,South,50.02,7.02"].join("\n"), { headers: { "content-type": "text/csv" } }),
});

beforeAll(async () => {
	server = await startServer("r22_gaia_track_frame_e2e", { FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_ADMIN_USERNAME: "trackadmin", FOSSANTIR_ADMIN_PASSWORD: "trackadmin local password" });
	cookie = (await login(server.origin, "trackadmin", "trackadmin local password")).cookie;
}, 480_000);

afterAll(async () => {
	await server?.stop();
	feed.stop(true);
});

test("production Gaia keeps the rail, tracks pane and map boundary at 1203 by 616", async () => {
	const source = await fetch(`${server.origin}/gotham/api/v1/sources`, { method: "POST", headers: { cookie, origin: server.origin, "content-type": "application/json" }, body: JSON.stringify({ title: "City deliveries", kind: "csv", url: `http://127.0.0.1:${feed.port}/fleet.csv`, allowPrivate: true, refreshSeconds: 10 }) }).then((r) => r.json() as Promise<{ id: string }>);
	const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";
	const { chromium } = await import(playwrightPath);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1203, height: 616 }, extraHTTPHeaders: { cookie } });
		await page.goto(`${server.origin}/workspace/gaiaHomeApp?mode=globe&side=tracks&source=${encodeURIComponent(source.id)}`);
		await page.getByRole("heading", { name: "Van 1", exact: true }).waitFor({ timeout: 240_000 });
		const boxes = await page.evaluate(() => {
			const box = (selector: string) => {
				const element = document.querySelector(selector);
				if (!element) return null;
				const r = element.getBoundingClientRect();
				return { x: r.x, y: r.y, width: r.width, height: r.height };
			};
			return { rail: box(".gx-side-rail"), pane: box(".gx-track-panel"), head: box(".gx-track-panel-head"), tools: box(".gx-track-panel-tools"), map: box(".gx-map-area"), scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight };
		});
		expect(boxes.rail?.width).toBe(36);
		expect(boxes.pane?.width).toBe(316);
		expect(boxes.pane?.x).toBe(boxes.rail ? boxes.rail.x + boxes.rail.width : -1);
		expect(boxes.head?.height).toBe(40);
		expect(boxes.tools?.height).toBe(40);
		expect(boxes.pane?.y).toBe(boxes.rail?.y);
		expect(boxes.pane?.height).toBe(boxes.rail?.height);
		expect(boxes.scrollWidth).toBeLessThanOrEqual(1203);
		expect(boxes.scrollHeight).toBeLessThanOrEqual(616);
		expect(boxes.map?.x).toBe(352);
		expect(boxes.map?.width).toBe(851);
		const map = page.locator(".gx-map-area");
		await page.getByRole("button", { name: "Close live tracks" }).click();
		await page.locator(".gx-track-panel").waitFor({ state: "detached" });
		expect(await map.boundingBox()).toEqual({ x: 36, y: boxes.map?.y ?? -1, width: 1167, height: boxes.map?.height ?? -1 });
		const rail = page.getByRole("button", { name: "Live tracks", exact: true });
		expect(await rail.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await page.getByRole("heading", { name: "Van 1", exact: true }).waitFor();
		expect(await map.boundingBox()).toEqual(boxes.map);

		await page.getByRole("heading", { name: "Van 1", exact: true }).click();
		const selectionClose = page.getByRole("button", { name: "Close selection" });
		await selectionClose.waitFor();
		await page.setViewportSize({ width: 320, height: 616 });
		await selectionClose.click({ timeout: 30_000 });
		await page.locator(".gx-sel").waitFor({ state: "detached" });
		await page.getByRole("textbox", { name: "Search tracks" }).click({ timeout: 30_000 });
		await page.getByRole("heading", { name: "Van 1", exact: true }).click();
		await selectionClose.waitFor();
		await page.getByRole("button", { name: "Close live tracks" }).focus();
		await page.keyboard.press("Tab");
		const search = page.getByRole("textbox", { name: "Search tracks" });
		expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
		expect(await search.evaluate((node) => {
			const { x, y, width, height } = node.getBoundingClientRect();
			return document.elementFromPoint(x + width / 2, y + height / 2) === node;
		})).toBe(true);
		const closeTracks = page.getByRole("button", { name: "Close live tracks" });
		expect(await closeTracks.evaluate((node) => {
			const { x, y, width, height } = node.getBoundingClientRect();
			const hit = document.elementFromPoint(x + width / 2, y + height / 2);
			return hit !== null && (hit === node || node.contains(hit));
		})).toBe(true);
		const myObjects = page.getByRole("button", { name: "My objects", exact: true });
		expect(await myObjects.evaluate((node) => {
			const { x, y, width, height } = node.getBoundingClientRect();
			const hit = document.elementFromPoint(x + width / 2, y + height / 2);
			return hit !== null && (hit === node || node.contains(hit));
		})).toBe(true);
		await selectionClose.focus();
		await selectionClose.click({ timeout: 30_000 });
		await page.locator(".gx-sel").waitFor({ state: "detached" });
	} finally {
		await browser.close();
	}
}, 480_000);
