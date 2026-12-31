import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { login, startServer } from "./auth-server";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const scratch = mkdtempSync(join(tmpdir(), "fossantir-avatars-browser-"));
let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, ...(init.headers as Record<string, string>) } });

beforeAll(async () => {
	server = await startServer("fossantir_test_avatars_browser", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "avatars-browser-pass",
		FOSSANTIR_GOTHAM_STATE: scratch,
	});
	cookie = (await login(server.origin, "admin", "avatars-browser-pass")).cookie;
	expect((await call("/fossantir/api/admin/product", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ product: "gotham" }) })).ok).toBe(true);
}, 240_000);

afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

test("the account menu shows the picture when there is one and initials otherwise", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		const account = page.getByRole("button", { name: "Account" });

		await page.goto(`${server.origin}/workspace/gotham-settings`);
		await account.locator("span.gx-avatar").waitFor({ timeout: 30_000 });
		expect(await account.locator("img").count()).toBe(0);
		expect((await account.locator("span.gx-avatar").textContent())?.trim()).toBe("A");

		expect((await call("/avatars/api/users/me", { method: "PUT", headers: { "content-type": "image/png" }, body: png })).ok).toBe(true);
		await page.reload();
		const img = account.locator("img.gx-avatar-image");
		await img.waitFor({ timeout: 30_000 });
		expect(await img.getAttribute("src")).toMatch(/^\/avatars\/api\/users\/[0-9a-f-]{36}\?v=[0-9a-f]{16}$/);
		await page.waitForFunction(() => {
			const el = document.querySelector<HTMLImageElement>("button[aria-label=Account] img");
			return Boolean(el?.complete && el.naturalWidth > 0);
		});

		await account.click();
		await page.locator(".gx-account-menu img.gx-avatar-image").waitFor();
		expect(await page.locator(".gx-account-menu a[href='/login/account']").count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);
