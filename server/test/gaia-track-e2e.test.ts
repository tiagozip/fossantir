import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
let step = 0;
const feed = Bun.serve({
	port: 0,
	fetch: () => {
		step += 1;
		const rows = [1, 2].map((id) => `${id},Van ${id},Delivery van,North,${50 + step * 0.01},${5 + id + step * 0.01}`);
		return new Response(["id,name,type,route,lat,lon", ...rows].join("\n"), { headers: { "content-type": "text/csv" } });
	},
});

beforeAll(async () => {
	server = await startServer("r21_gaia_track_e2e", { FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_ADMIN_USERNAME: "trackadmin", FOSSANTIR_ADMIN_PASSWORD: "trackadmin local password" });
	cookie = (await login(server.origin, "trackadmin", "trackadmin local password")).cookie;
}, 900_000);

afterAll(async () => {
	await server?.stop();
	feed.stop(true);
});

test("live tracks select, follow, trail and save against the real server and database", async () => {
	const source = await fetch(`${server.origin}/gotham/api/v1/sources`, { method: "POST", headers: { cookie, origin: server.origin, "content-type": "application/json" }, body: JSON.stringify({ title: "City deliveries", kind: "csv", url: `http://127.0.0.1:${feed.port}/fleet.csv`, allowPrivate: true, refreshSeconds: 10 }) }).then((r) => r.json() as Promise<{ id: string }>);
	expect(source.id).toBeTruthy();
	const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";
	const { chromium } = await import(playwrightPath);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { cookie } });
		page.on("console", (m: { text: () => string }) => { if (m.text().includes("CTXDBG")) console.log(m.text()); });
		await page.goto(`${server.origin}/workspace/gaiaHomeApp?mode=globe&side=tracks&source=${encodeURIComponent(source.id)}`);
		await page.getByRole("heading", { name: "Van 1", exact: true }).waitFor({ timeout: 240_000 });
		expect(await page.getByRole("heading", { name: "Van 2", exact: true }).count()).toBe(1);
		await page.getByRole("heading", { name: "Van 2", exact: true }).click();
		await page.locator(".gx-sel-title", { hasText: "Van 2" }).waitFor();
		expect(await page.locator(".gx-sel-kv").textContent()).toContain("City deliveries");
		expect(await page.locator(".gx-track-card-selected").count()).toBe(1);
		await page.getByRole("button", { name: "More actions for Van 1" }).click();
		await page.getByRole("menuitem", { name: "Follow on map", exact: true }).click();
		expect(await page.getByRole("button", { name: "Stop following", exact: true }).count()).toBe(1);
		await page.locator(".gx-sel-title").click();
		await page.keyboard.press("0");
		await page.waitForFunction(() => !document.querySelector('[aria-label="Stop following"]'));
		await page.getByRole("button", { name: "More actions for Van 1" }).click();
		await page.evaluate(() => {
			const seen = window as unknown as { __notices: string[] };
			seen.__notices = [];
			new MutationObserver(() => {
				for (const node of document.querySelectorAll("output")) if (node.textContent) seen.__notices.push(node.textContent);
			}).observe(document.body, { childList: true, subtree: true, characterData: true });
		});
		await page.getByRole("menuitem", { name: "Show trail" }).click();
		await page.waitForFunction(() => (window as unknown as { __notices: string[] }).__notices.includes("Trail shown for Van 1."));
		await page.waitForFunction(() => (document.querySelector(".gx-live-trail")?.getAttribute("d") ?? "").split("L").length >= 2, undefined, { timeout: 40_000 });
		const marker = await page.evaluate(() => {
			const point = document.querySelector(".gx-live-point");
			if (!point) return null;
			const a = point.getBoundingClientRect();
			return { x: a.x + a.width / 2, y: a.y + a.height / 2 };
		});
		if (!marker) throw new Error("No live marker rendered");
		await page.mouse.click(marker.x, marker.y, { button: "right" });
		await page.getByRole("menuitem", { name: /Show in Selection/ }).waitFor();
		expect(await page.getByRole("menuitem", { name: "Center map here" }).count()).toBe(1);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Add to my objects" }).first().click();
		await page.getByText("Added to my objects.").waitFor();
		const prefs = await fetch(`${server.origin}/gotham/api/users/me/prefs`, { headers: { cookie } }).then((r) => r.json() as Promise<{ trackIds: string[] }>);
		expect(prefs.trackIds).toContain(JSON.stringify([source.id, "1"]));
		await page.reload();
		await page.getByRole("heading", { name: "Van 1", exact: true }).waitFor({ timeout: 240_000 });
		await page.getByRole("button", { name: "My objects", exact: true }).click();
		expect(await page.getByRole("heading", { name: "Van 2", exact: true }).count()).toBe(0);
		expect(await page.getByRole("button", { name: "Remove from my objects" }).count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 900_000);
