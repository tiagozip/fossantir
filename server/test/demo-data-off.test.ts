import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import type { Browser, Page } from "playwright";
import { capToken } from "../../scripts/cap-token.cjs";
import { gothamPaths } from "../../web/gotham/paths";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Browser;
let page: Page;
let db: SQL;
let cookie = "";
const errors: string[] = [];

const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		redirect: "manual",
		headers: { cookie, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) },
	});

const count = async (query: Promise<unknown>) => ((await query) as { n: number }[])[0].n;

beforeAll(async () => {
	server = await startServer("fossantir_test_demo_off", {
		FOSSANTIR_DEMO_DATA: "0",
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "demo-off-pass",
	});
	db = new SQL(server.pg, { max: 1 });
	const { chromium } = await import("playwright");
	browser = await chromium.launch();
	page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
	page.on("pageerror", (error) => errors.push(`${page.url()} ${error.message}`));
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await db?.close();
	await server?.stop();
});

test("a fresh database has no demo resources, datasets or link types", async () => {
	const rids = ((await db`select rid from resources order by rid`) as { rid: string }[]).map((r) => r.rid);
	expect(rids).toEqual(["ri.compass.main.folder.0", "ri.compass.main.folder.aip-analyses", "ri.compass.main.folder.home"]);
	expect(await count(db`select count(*)::int as n from transactions`)).toBe(0);
	expect(await count(db`select count(*)::int as n from files`)).toBe(0);
	expect(await count(db`select count(*)::int as n from link_types`.catch(() => [{ n: 0 }]))).toBe(0);
	expect(await count(db`select count(*)::int as n from gotham_items`)).toBe(0);
	expect(await count(db`select count(*)::int as n from users where is_admin`)).toBe(1);
	expect(await count(db`select count(*)::int as n from auth_providers`)).toBeGreaterThan(0);
});

test("sign-in and compass load against an empty instance", async () => {
	const signIn = await page.goto(`${server.origin}/login`);
	expect(signIn?.status()).toBeLessThan(400);
	const session = await page.request.post(`${server.origin}/login/password`, {
		headers: { origin: server.origin },
		data: { username: "admin", password: "demo-off-pass", capToken: await capToken(server.origin) },
	});
	expect(session.ok()).toBe(true);
	cookie = (await login(server.origin, "admin", "demo-off-pass")).cookie;
	const compass = await page.goto(`${server.origin}/workspace/compass`);
	expect(compass?.status()).toBe(200);
	const children = await call("/compass/api/folders/ri.compass.main.folder.home/children?limit=100").then((r) => r.json());
	const names = (children.values ?? children.children ?? children ?? []).map?.((x: { name?: string; resource?: { name?: string } }) => x.name ?? x.resource?.name) ?? [];
	expect(names.filter((name: string) => name !== "AIP Analyses")).toEqual([]);
	const objectTypes = await call("/api/v2/ontologies").then((r) => (r.ok ? r.json() : { data: [] }));
	expect(JSON.stringify(objectTypes)).not.toContain("tracked_assets");
}, 240_000);

test("each gotham app loads with an empty state and no errors", async () => {
	expect((await call("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: "gotham" }) })).ok).toBe(true);
	const failed: string[] = [];
	for (const [app, path] of Object.entries(gothamPaths)) {
		const response = await page.goto(`${server.origin}/workspace/${path}`);
		if (!response || response.status() >= 400) {
			failed.push(`${app} returned ${response?.status()}`);
			continue;
		}
		await page.locator(".gx-bar").waitFor({ timeout: 30_000 });
		await page.waitForLoadState("networkidle").catch(() => undefined);
		const text = await page.locator("body").innerText();
		if (/Could not load|Something went wrong|failed to load/i.test(text)) failed.push(`${app} shows an error`);
	}
	expect(failed).toEqual([]);
	expect(errors).toEqual([]);
	expect(await count(db`select count(*)::int as n from gotham_items where kind = 'channels'`)).toBe(0);
	const boards = (await db`select data from gotham_items where kind = 'boards'`) as { data: { cards?: unknown[] } }[];
	expect(boards.every((board) => !board.data.cards?.length)).toBe(true);
	expect(await count(db`select count(*)::int as n from gotham_items where kind not in ('boards', 'settings')`)).toBe(0);
}, 240_000);
