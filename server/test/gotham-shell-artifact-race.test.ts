import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
let slowId = "";
let fastId = "";
let missingId = "";

const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, headers: { cookie, "content-type": "application/json", origin: server.origin, ...(init.headers ?? {}) } });

beforeAll(async () => {
	server = await startServer("fossantir_test_shell_artifact_race", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
		FOSSANTIR_PRODUCT: "gotham",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
	const make = (title: string) => call("/gotham/api/v1/graphs", { method: "POST", body: JSON.stringify({ title }) }).then((r) => r.json());
	slowId = (await make("Slow graph")).id;
	fastId = (await make("Fast graph")).id;
	const doomed = await make("Doomed graph");
	missingId = doomed.id;
	await call(`/gotham/api/v1/graphs/${encodeURIComponent(missingId)}`, { method: "DELETE" });
}, 240_000);

afterAll(async () => {
	await server?.stop();
});

test("a slow artifact load does not replace a file opened after it", async () => {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/graph`);
		await page.waitForSelector(".gx-artifact-title", { timeout: 60000 });
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route(`**/gotham/api/v1/graphs/${encodeURIComponent(slowId)}`, async (route) => {
			await gate;
			await route.continue();
		});
		const open = (id: string) =>
			page.evaluate((rid) => {
				history.pushState(null, "", `/workspace/graph?graph=${encodeURIComponent(rid)}`);
				dispatchEvent(new PopStateEvent("popstate"));
			}, id);
		await open(slowId);
		await page.waitForTimeout(300);
		await open(fastId);
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Fast graph", undefined, { timeout: 15000 });
		release();
		await page.waitForTimeout(1500);
		expect((await page.textContent(".gx-artifact-title"))?.trim()).toBe("Fast graph");
		expect(new URL(page.url()).searchParams.get("graph")).toBe(fastId);
	} finally {
		await browser.close();
	}
}, 240_000);

test("a failed open reports the error instead of leaving the app loading", async () => {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/graph`);
		await page.waitForSelector(".gx-artifact-title", { timeout: 60000 });
		const status = await page.evaluate(async (rid) => {
			const response = await fetch(`/gotham/api/v1/graphs/${encodeURIComponent(rid)}`, { credentials: "same-origin" });
			return response.status;
		}, missingId);
		expect(status).toBe(404);
		await page.evaluate((rid) => {
			history.pushState(null, "", `/workspace/graph?graph=${encodeURIComponent(rid)}`);
			dispatchEvent(new PopStateEvent("popstate"));
		}, missingId);
		await page.waitForTimeout(2500);
		expect(new URL(page.url()).searchParams.get("graph")).toBe(missingId);
		expect((await page.textContent(".gx-artifact-title"))?.trim()).not.toBe("Doomed graph");
	} finally {
		await browser.close();
	}
}, 240_000);

test("the artifact title input has an accessible name and renames through it", async () => {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/graph?graph=${encodeURIComponent(fastId)}`);
		await page.waitForSelector(".gx-artifact-title", { timeout: 60000 });
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Fast graph", undefined, { timeout: 15000 });
		await page.locator(".gx-artifact-title").click();
		const title = page.getByRole("textbox", { name: "Title", exact: true });
		await title.waitFor({ timeout: 15000 });
		await title.fill("Renamed from the bar");
		await title.press("Enter");
		await page.waitForFunction(
			async (id) => {
				const res = await fetch(`/gotham/api/v1/graphs/${encodeURIComponent(id)}`, { credentials: "same-origin" });
				return (await res.json()).title === "Renamed from the bar";
			},
			fastId,
			{ timeout: 15000 },
		);
	} finally {
		await browser.close();
	}
}, 240_000);
