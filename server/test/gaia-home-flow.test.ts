import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("r20_gaia_home_flow", { FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_ADMIN_USERNAME: "homeadmin", FOSSANTIR_ADMIN_PASSWORD: "homeadmin local password" });
	cookie = (await login(server.origin, "homeadmin", "homeadmin local password")).cookie;
}, 240_000);

afterAll(async () => { await server?.stop(); });

test("Gaia Home lists stored artifacts and preserves editor deep links", async () => {
	const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";
	const { chromium } = await import(playwrightPath);
	const create = async (kind: string, title: string) => {
		const response = await fetch(`${server.origin}/gotham/api/v1/${kind}`, { method: "POST", headers: { cookie, origin: server.origin, "content-type": "application/json" }, body: JSON.stringify({ title }) });
		expect(response.status).toBe(200);
		return response.json() as Promise<{ id: string }>;
	};
	const map = await create("maps", "Home test map");
	const deck = await create("decks", "Home test deck");
	await create("sheets", "Home test sheet");
	const starred = await fetch(`${server.origin}/gotham/api/users/me/prefs`, { method: "PUT", headers: { cookie, origin: server.origin, "content-type": "application/json" }, body: JSON.stringify({ stars: [`/workspace/gaiaHomeApp?map=${encodeURIComponent(map.id)}`] }) });
	expect(starred.status).toBe(200);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1662, height: 1080 }, extraHTTPHeaders: { cookie } });
		let failDecks = true;
		await page.route("**/gotham/api/v1/decks", async (route: { fulfill: (options: { status: number; contentType: string; body: string }) => Promise<void>; continue: () => Promise<void> }) => {
			if (failDecks) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Unavailable" }) });
			return route.continue();
		});
		await page.goto(`${server.origin}/workspace/gaiaHomeApp?home=1`);
		await page.getByRole("alert").filter({ hasText: "Could not load artifacts" }).waitFor();
		expect(await page.getByText("No artifacts found", { exact: true }).count()).toBe(0);
		failDecks = false;
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await page.getByRole("heading", { name: "Gaia home" }).waitFor();
		for (const title of ["Home test map", "Home test deck", "Home test sheet"]) await page.getByText(title, { exact: true }).waitFor();
		await page.getByRole("button", { name: "Slide decks", exact: true }).click();
		await page.getByText("Home test deck", { exact: true }).click();
		expect(new URL(page.url()).pathname).toBe("/workspace/slidesHomeApp");
		expect(new URL(page.url()).searchParams.get("deck")).toBe(deck.id);
		await page.goto(`${server.origin}/workspace/gaiaHomeApp?home=1`);
		await page.getByRole("complementary", { name: "Artifact filters" }).getByRole("button", { name: "Created by me", exact: true }).click();
		for (const title of ["Home test map", "Home test deck", "Home test sheet"]) await page.getByText(title, { exact: true }).waitFor();
		await page.getByRole("complementary", { name: "Artifact filters" }).getByRole("button", { name: "Shared with me", exact: true }).click();
		await page.getByText("No artifacts found", { exact: true }).waitFor();
		await page.getByRole("complementary", { name: "Artifact filters" }).getByRole("button", { name: "Favorites", exact: true }).click();
		await page.getByText("Home test map", { exact: true }).waitFor();
		expect(await page.getByText("Home test deck", { exact: true }).count()).toBe(0);
		expect(await page.getByText("Home test sheet", { exact: true }).count()).toBe(0);
		await page.getByRole("complementary", { name: "Artifact filters" }).getByRole("button", { name: "All artifacts", exact: true }).click();
		await page.getByRole("button", { name: "Maps", exact: true }).click();
		await page.getByText("Home test map", { exact: true }).click();
		await page.locator(".gx-map-area").waitFor();
		expect(new URL(page.url()).searchParams.get("map")).toBe(map.id);
		await page.goto(`${server.origin}/workspace/gaiaHomeApp/#?tab=sheets`);
		await page.locator(".gx-sh").waitFor({ timeout: 15000 });
		expect(new URL(page.url()).hash).toContain("tab=sheets");
		expect(await page.title()).toContain("Sheets");
	} finally { await browser.close(); }
}, 240_000);
