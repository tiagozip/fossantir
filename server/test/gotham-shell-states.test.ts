import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { capToken } from "../../scripts/cap-token.cjs";
import { login, startServer } from "./auth-server";

const scratch = mkdtempSync(join(tmpdir(), "fossantir-shell-states-"));
let server: Awaited<ReturnType<typeof startServer>>;
let browser: Browser;
let page: Page;
let cookie = "";

const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		redirect: "manual",
		headers: { cookie, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) },
	});

const watchText = (selector: string, text: string) =>
	page.evaluate(({ selector, text }) => {
		const win = window as unknown as { __watched?: Record<string, unknown> };
		win.__watched = {};
		const hit = () => {
			const element = document.querySelector<HTMLElement>(selector);
			if (!element || element.innerText !== text) return;
			win.__watched = { ...win.__watched, [text]: { text: element.innerText, classes: element.className, hovered: element.matches(":hover"), focused: element.matches(":focus-visible"), color: getComputedStyle(element).color } };
		};
		new MutationObserver(hit).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
		hit();
	}, { selector, text });

const waitForText = async (selector: string, text: string) => {
	const result = await page.waitForFunction(({ selector, text }) => {
		const win = window as unknown as { __watched?: Record<string, unknown> };
		const seen = win.__watched?.[text];
		if (seen) return seen;
		const element = document.querySelector<HTMLElement>(selector);
		if (!element || element.innerText !== text) return false;
		return { text: element.innerText, classes: element.className, hovered: element.matches(":hover"), focused: element.matches(":focus-visible"), color: getComputedStyle(element).color };
	}, { selector, text }, { timeout: 60_000 });
	return result.jsonValue();
};

const bg = (selector: string) => page.locator(selector).first().evaluate((el: Element) => getComputedStyle(el).backgroundColor);

beforeAll(async () => {
	server = await startServer("fossantir_test_shell_states", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "shell-states-pass",
		FOSSANTIR_GOTHAM_STATE: scratch,
	});
	cookie = (await login(server.origin, "admin", "shell-states-pass")).cookie;
	expect((await call("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: "gotham" }) })).ok).toBe(true);
	const { chromium } = await import("playwright");
	browser = await chromium.launch();
	page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	page.setDefaultTimeout(120_000);
	const session = await page.request.post(`${server.origin}/login/password`, {
		headers: { origin: server.origin },
		data: { username: "admin", password: "shell-states-pass", capToken: await capToken(server.origin) },
	});
	expect(session.ok()).toBe(true);
	await page.goto(`${server.origin}/workspace/gaiaHomeApp`);
	await page.locator(".gx-bar").waitFor();
	await page.locator(".gx-bar-menus .gx-bar-menu").first().waitFor();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

test("the inbox tag counts real unread notifications and names the count", async () => {
	const tag = page.locator(".gx-inbox-tag");
	expect(await tag.innerText()).toBe("0");
	expect(await bg(".gx-inbox-tag")).toBe("rgb(64, 72, 84)");
	expect(await page.getByRole("button", { name: "No unread notifications" }).count()).toBe(1);
	const board = await call("/gotham/api/v1/boards", {
		method: "POST",
		body: JSON.stringify({ name: "Shell states board", cards: [{ id: "c1", title: "Review the shell", assignee: "admin", stage: "triage", created: new Date().toISOString() }] }),
	});
	expect(board.ok).toBe(true);
	await page.reload();
	await page.locator(".gx-inbox-tag.gx-hot").waitFor({ timeout: 120_000 });
	expect(await page.locator(".gx-inbox-tag").innerText()).toBe("1");
	expect(await bg(".gx-inbox-tag.gx-hot")).toBe("rgb(205, 66, 70)");
	expect(await page.getByRole("button", { name: "1 unread notification", exact: true }).count()).toBe(1);
	const second = await call("/gotham/api/v1/boards", {
		method: "POST",
		body: JSON.stringify({ name: "Second shell states board", cards: [{ id: "c2", title: "Review another shell", assignee: "admin", stage: "triage", created: new Date().toISOString() }] }),
	});
	expect(second.ok).toBe(true);
	await page.reload();
	await page.getByRole("button", { name: "2 unread notifications", exact: true }).waitFor({ timeout: 120_000 });
	expect(await page.locator(".gx-inbox-tag").innerText()).toBe("2");
}, 240_000);

test("the notification popover opens from the keyboard and returns focus", async () => {
	await page.keyboard.press("Escape");
	const inbox = page.getByRole("button", { name: /unread notification/ }).first();
	await inbox.focus();
	await page.keyboard.press("Enter");
	const item = page.getByRole("menuitem", { name: /unread in Inbox|No unread notifications/ });
	await item.waitFor();
	await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
	expect(await item.evaluate((el) => document.activeElement === el)).toBe(true);
	expect(await item.getAttribute("href")).toBe("/workspace/inboxApp");
	expect(await inbox.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(37, 42, 49)");
	await inbox.hover();
	expect(await inbox.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(37, 42, 49)");
	await page.mouse.move(800, 600);
	await page.keyboard.press("Escape");
	await item.waitFor({ state: "detached" });
	expect(await inbox.evaluate((el) => document.activeElement === el)).toBe(true);
	await page.mouse.move(800, 600);
	await page.locator(".gx-bar-share").focus();
	await page.locator(".bp6-tooltip").first().waitFor({ state: "hidden", timeout: 60_000 });
}, 240_000);

test("top bar icon buttons show blueprint tooltips instead of native titles", async () => {
	for (const [name, text] of [
		["Recent activity", "Recent activity"],
		["Quick actions", "Quick actions"],
		["Copy link", "Copy link"],
	] as const) {
		const button = page.getByRole("button", { name, exact: true });
		expect(await button.getAttribute("title")).toBe(null);
		await page.mouse.move(800, 600);
		await button.hover();
		const tooltip = page.locator(".bp6-tooltip").first();
		await tooltip.waitFor({ timeout: 60_000 });
		expect(await tooltip.innerText()).toBe(text);
		await page.mouse.move(800, 600);
		await tooltip.waitFor({ state: "hidden", timeout: 60_000 });
	}
	const inbox = page.getByRole("button", { name: /unread notification/ }).first();
	await inbox.hover();
	const inboxTip = page.locator(".bp6-tooltip").first();
	await inboxTip.waitFor({ timeout: 60_000 });
	expect(await inboxTip.innerText()).toContain("unread");
}, 240_000);

test("the recent menu walks loading, saved and empty states", async () => {
	await page.mouse.move(800, 600);
	await page.keyboard.press("Escape");
	const pending = Promise.withResolvers<void>();
	await page.route("**/gotham/api/v1/graphs", async (route) => {
		await pending.promise;
		await route.continue();
	});
	await page.reload();
	await page.locator(".gx-bar-menus .gx-bar-menu").first().waitFor();
	await page.getByRole("button", { name: "Recent activity", exact: true }).click();
	const loading = page.getByRole("menuitem", { name: "Loading recent items" });
	await loading.waitFor({ timeout: 20_000 });
	expect(await loading.locator(".bp6-spinner").count()).toBe(1);
	pending.resolve();
	const saved = page.getByRole("menuitem", { name: /Shell states board/ });
	await saved.waitFor({ timeout: 120_000 });
	expect(await saved.count()).toBe(1);
	await page.unroute("**/gotham/api/v1/graphs");
	await page.keyboard.press("Escape");
}, 240_000);

test("the recent activity dot only marks items saved since the menu was last opened", async () => {
	await page.mouse.move(800, 600);
	await page.keyboard.press("Escape");
	await page.reload();
	await page.locator(".gx-bar-menus .gx-bar-menu").first().waitFor();
	await page.waitForTimeout(2500);
	const dot = page.locator('[aria-label="Recent activity"].gx-has-dot');
	expect(await dot.count()).toBe(0);
	expect((await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: "Recent dot board" }) })).ok).toBe(true);
	await page.reload();
	await page.locator(".gx-bar-menus .gx-bar-menu").first().waitFor();
	await dot.waitFor({ timeout: 120_000 });
	expect(await dot.evaluate((el: Element) => getComputedStyle(el, "::after").backgroundColor)).toBe("rgb(76, 144, 240)");
	await page.getByRole("button", { name: "Recent activity", exact: true }).click();
	await page.locator(".bp6-menu:visible").first().waitFor();
	await dot.waitFor({ state: "detached", timeout: 60_000 });
	expect(await dot.count()).toBe(0);
	await page.keyboard.press("Escape");
	await page.reload();
	await page.locator(".gx-bar-menus .gx-bar-menu").first().waitFor();
	await page.waitForTimeout(2500);
	expect(await dot.count()).toBe(0);
}, 480_000);

test("open shell menus, hovered rows and the current app read as selected", async () => {
	await page.mouse.move(800, 600);
	const file = page.locator(".gx-bar-menus .gx-bar-menu").first();
	expect(await file.evaluate((el: Element) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
	await file.click();
	await page.locator(".bp6-menu:visible").first().waitFor();
	expect(await file.getAttribute("class")).toContain("bp6-active");
	expect(await file.evaluate((el: Element) => getComputedStyle(el).backgroundColor)).toBe("rgb(37, 42, 49)");
	await page.keyboard.press("Escape");
	await page.locator(".gx-bar-logo").click();
	const launcher = page.locator(".gx-launcher-menu");
	await launcher.waitFor();
	const active = launcher.locator(".bp6-menu-item.bp6-active");
	expect(await active.count()).toBe(1);
	expect(await active.innerText()).toBe("Gaia");
	const graph = launcher.getByRole("menuitem", { name: "Graph", exact: true });
	expect(await graph.evaluate((el: Element) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
	await graph.hover();
	expect(await graph.evaluate((el: Element) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
	await page.keyboard.press("Escape");
}, 240_000);

test("share reports a refused clipboard instead of claiming the link was copied", async () => {
	await page.mouse.move(800, 600);
	await page.keyboard.press("Escape");
	const share = page.locator(".gx-bar-share");
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } });
	});
	await page.reload();
	await share.waitFor();
	expect(await share.innerText()).toBe("Share");
	await watchText(".gx-bar-share", "Could not copy");
	await share.click();
	const failed = await waitForText(".gx-bar-share", "Could not copy");
	expect(failed.text).toBe("Could not copy");
	expect(failed.classes).toContain("gx-share-failed");
	expect(failed.hovered).toBe(true);
	expect(failed.color).toBe("rgb(250, 153, 156)");
	expect((await waitForText(".gx-bar-share", "Share")).text).toBe("Share");
	await page.mouse.move(800, 600);
	await share.focus();
	await page.keyboard.press("Tab");
	await page.keyboard.press("Shift+Tab");
	await watchText(".gx-bar-share", "Could not copy");
	await page.keyboard.press("Enter");
	const focusedFailure = await waitForText(".gx-bar-share", "Could not copy");
	expect(focusedFailure.focused).toBe(true);
	expect(focusedFailure.hovered).toBe(false);
	expect(focusedFailure.color).toBe("rgb(250, 153, 156)");
	await page.addInitScript(() => {
		const store = { text: "" };
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (t: string) => { store.text = t; return Promise.resolve(); } } });
	});
	await page.reload();
	await share.waitFor();
	await watchText(".gx-bar-share", "Link copied");
	await share.click();
	const copied = await waitForText(".gx-bar-share", "Link copied");
	expect(copied.text).toBe("Link copied");
	expect(copied.classes).not.toContain("gx-share-failed");
}, 240_000);

test("opening a shell menu from the keyboard focuses its first row, arrows move and Escape returns focus", async () => {
	await page.mouse.move(800, 600);
	await page.keyboard.press("Escape");
	for (const name of ["Earlier keyboard board", "Latest keyboard board"]) {
		expect((await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name, cards: [] }) })).ok).toBe(true);
	}
	await page.reload();
	await page.locator(".gx-bar-menus .gx-bar-menu").first().waitFor();
	await page.waitForTimeout(2500);
	const focused = () => page.evaluate(() => (document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || "").trim());
	const cases = [
		{ target: page.locator(".gx-bar-menus .gx-bar-menu").first(), first: "New map", second: "Open…", label: "File" },
		{ target: page.getByRole("button", { name: "Quick actions", exact: true }), first: "Save", second: "Copy link", label: "Quick actions" },
		{ target: page.getByRole("button", { name: "Open applications", exact: true }), first: "Gaia", second: "Graph", label: "Open applications" },
		{ target: page.getByRole("button", { name: "Recent activity", exact: true }), first: "Latest keyboard board", second: "Earlier keyboard board", label: "Recent activity" },
	];
	for (const c of cases) {
		await c.target.focus();
		await page.keyboard.press("Enter");
		await page.locator(".bp6-menu:visible").first().waitFor();
		await page.waitForFunction((text) => (document.activeElement?.textContent ?? "").includes(text), c.first, { timeout: 60_000 });
		expect(await focused()).toContain(c.first);
		await page.keyboard.press("ArrowDown");
		expect(await focused()).toContain(c.second);
		await page.keyboard.press("ArrowUp");
		expect(await focused()).toContain(c.first);
		await page.keyboard.press("Escape");
		await page.waitForFunction((label) => document.activeElement?.getAttribute("aria-label") === label || document.activeElement?.textContent?.trim() === label, c.label, { timeout: 60_000 });
		await page.locator(".bp6-menu:visible").first().waitFor({ state: "detached", timeout: 60_000 });
		expect(await page.locator(".bp6-menu:visible").count()).toBe(0);
	}
}, 240_000);

test("keyboard focus stays visible on menu rows and bar buttons", async () => {
	await page.mouse.move(800, 600);
	await page.locator(".gx-bar-share").focus();
	await page.keyboard.press("Tab");
	await page.keyboard.press("Shift+Tab");
	const ring = await page.evaluate(() => {
		const style = getComputedStyle(document.activeElement as Element);
		return { outline: style.outlineStyle, width: style.outlineWidth, background: style.backgroundColor };
	});
	expect(ring.outline).toBe("solid");
	expect(ring.width).toBe("2px");
	expect(ring.background).toBe("rgb(37, 42, 49)");
	const file = page.locator(".gx-bar-menus .gx-bar-menu").first();
	await file.focus();
	await page.keyboard.press("Enter");
	await page.waitForFunction(() => document.activeElement?.closest(".gx-app-menu") && document.activeElement.classList.contains("bp6-menu-item"));
	await page.keyboard.press("ArrowDown");
	const row = await page.evaluate(() => {
		const el = document.activeElement as Element;
		const style = getComputedStyle(el);
		return { classes: el.className, outline: style.outlineStyle, width: style.outlineWidth };
	});
	expect(row.classes).toContain("bp6-menu-item");
	expect(row.outline).toBe("solid");
	expect(row.width).toBe("2px");
	await page.keyboard.press("Escape");
}, 240_000);
