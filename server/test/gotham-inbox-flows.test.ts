import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Page } from "playwright";
import { login, startServer } from "./auth-server";
import { pauseSoon } from "./clock-pause";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
let authorId = "";
let meId = "";
let boardId = "";
let call = (_path: string, _init: RequestInit = {}): Promise<Response> => Promise.reject(new Error("not ready"));
let asAuthor = (_path: string, _init: RequestInit = {}): Promise<Response> => Promise.reject(new Error("not ready"));

beforeAll(async () => {
	server = await startServer(`fossantir_test_inbox_flows_${Date.now()}`, {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
		FOSSANTIR_PRODUCT: "gotham",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
	call = (path: string, init: RequestInit = {}) =>
		fetch(`${server.origin}${path}`, { ...init, headers: { cookie, "content-type": "application/json", origin: server.origin, ...(init.headers ?? {}) } });
	const author = await call("/fossantir/api/admin/users", {
		method: "POST",
		body: JSON.stringify({ username: "fielder", displayName: "Jess Fielder", email: "fielder@example.com", password: "fielder password 1" }),
	}).then((r) => r.json());
	authorId = author.id;
	const authorCookie = (await login(server.origin, "fielder", "fielder password 1")).cookie;
	asAuthor = (path: string, init: RequestInit = {}) =>
		fetch(`${server.origin}${path}`, { ...init, headers: { cookie: authorCookie, "content-type": "application/json", origin: server.origin, ...(init.headers ?? {}) } });
	const me = await call("/gotham/api/users/me").then((r) => r.json());
	meId = me.id;
	const board = await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: "Maritime watch", cards: [{ id: "card-1", type: "object", pk: "1", title: "Confirm vessel identity", stage: "doing", priority: 1, checks: [false, false, false, false], assignee: me.id, created: new Date().toISOString(), log: [{ at: new Date().toISOString(), text: "Created" }] }] }) }).then((r) => r.json());
	boardId = board.id;
	for (const name of ["north", "south", "east"]) {
		const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name, kind: "channel" }) }).then((r) => r.json());
		await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, me.id] }) });
		await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: `@root alert in ${name}`, mentions: [{ type: "user", pk: me.id, title: me.displayName }] }) });
	}
}, 240_000);

afterAll(async () => {
	await server?.stop();
});

const until = async <T>(read: () => Promise<T>, want: T) => {
	const end = Date.now() + 10000;
	let got = await read();
	while (JSON.stringify(got) !== JSON.stringify(want) && Date.now() < end) {
		await Bun.sleep(100);
		got = await read();
	}
	expect(got).toEqual(want);
};

const pressPaused = async (page: Page, ...keys: string[]) => {
	await page.clock.install();
	await pauseSoon(page);
	for (const key of keys) await page.keyboard.press(key);
};

const openInbox = async (page: Page) => {
	await page.context().addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
	await page.goto(`${server.origin}/workspace/inboxApp`, { waitUntil: "networkidle" });
	await page.locator(".gx-ib-item").first().waitFor();
};

test("arrow keys move the selection and open the first message on down", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 615 } });
		await openInbox(page);
		await page.keyboard.press("ArrowDown");
		await until(() => page.locator(".gx-ib-item.gx-active").count(), 1);
		const first = await page.locator(".gx-ib-item.gx-active .gx-ib-subject").innerText();
		await page.keyboard.press("ArrowDown");
		const second = await page.locator(".gx-ib-item.gx-active .gx-ib-subject").innerText();
		expect(second).not.toBe(first);
		await page.keyboard.press("ArrowUp");
		await until(() => page.locator(".gx-ib-item.gx-active .gx-ib-subject").innerText(), first);
	} finally {
		await browser.close();
	}
}, 240_000);

test("arrow triage keeps the focused message visible in a scrolling list", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "scrolling-triage-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	for (let i = 0; i < 12; i++) await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: `@root scrolling alert ${i}`, mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch({ args: ["--enable-features=NetworkServiceInProcess"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 320 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "scrolling-triage-watch" }).click();
		await page.locator(".gx-ib-open").first().click();
		for (let i = 0; i < 10; i++) {
			await page.keyboard.press("ArrowDown");
			await until(() => page.locator(".gx-ib-open").nth(i + 1).evaluate((node) => node === document.activeElement), true);
		}
		const bounds = await page.locator(".gx-ib-open").nth(10).evaluate((node) => {
			const row = node.getBoundingClientRect();
			const list = node.closest(".gx-ib-items")?.getBoundingClientRect();
			if (!list) throw new Error("missing list");
			return { top: row.top, bottom: row.bottom, listTop: list.top, listBottom: list.bottom };
		});
		expect(bounds.top).toBeGreaterThanOrEqual(bounds.listTop);
		expect(bounds.bottom).toBeLessThanOrEqual(bounds.listBottom);
		await page.locator(".gx-ib-items").evaluate((node) => { node.scrollTop = 0; });
		const archive = page.getByRole("button", { name: "Archive", exact: true });
		await archive.focus();
		await page.keyboard.press("Enter");
		await until(() => page.locator(".gx-ib-item.gx-active .gx-ib-open").evaluate((node) => node === document.activeElement), true);
		const following = await page.locator(".gx-ib-item.gx-active .gx-ib-open").evaluate((node) => {
			const row = node.getBoundingClientRect();
			const list = node.closest(".gx-ib-items")?.getBoundingClientRect();
			if (!list) throw new Error("missing list");
			return { top: row.top, bottom: row.bottom, listTop: list.top, listBottom: list.bottom };
		});
		expect(following.top).toBeGreaterThanOrEqual(following.listTop);
		expect(following.bottom).toBeLessThanOrEqual(following.listBottom);
	} finally {
		await browser.close();
	}
}, 240_000);

test("Enter opens the focused message row instead of a different selected row", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "focused-enter-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const first = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root focused first", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const second = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root focused second", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch({ args: ["--enable-features=NetworkServiceInProcess"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "focused-enter-watch" }).click();
		const selected = page.locator(".gx-ib-open").first();
		const focused = page.locator(".gx-ib-open").nth(1);
		expect(await page.locator(".gx-ib-open").count()).toBe(2);
		await selected.click();
		await focused.focus();
		await page.keyboard.press("Enter");
		await page.waitForURL(/\/workspace\/gothamChatApp\?/);
		expect(new URL(page.url()).searchParams.get("message")).toBe(first.id);
		expect(first.id).not.toBe(second.id);
	} finally {
		await browser.close();
	}
}, 240_000);

test("click then ArrowDown then Enter opens the newly selected message", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "arrow-enter-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const first = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root arrow first", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const second = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root arrow second", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch({ args: ["--enable-features=NetworkServiceInProcess"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "arrow-enter-watch" }).click();
		await page.locator(".gx-ib-open").first().click();
		await page.keyboard.press("ArrowDown");
		await until(() => page.locator(".gx-ib-open").nth(1).getAttribute("aria-current"), "true");
		await page.keyboard.press("Enter");
		await page.waitForURL(/\/workspace\/gothamChatApp\?/);
		expect(new URL(page.url()).searchParams.get("message")).toBe(first.id);
		expect(first.id).not.toBe(second.id);
	} finally {
		await browser.close();
	}
}, 240_000);

test("arrow focus handoff does not steal deliberate toolbar focus", async () => {
	const browser = await chromium.launch({ args: ["--enable-features=NetworkServiceInProcess"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open").first().click();
		await page.evaluate(() => {
			const row = document.querySelector<HTMLElement>(".gx-ib-open");
			row?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
			document.querySelector<HTMLElement>("button[aria-label='Inbox settings']")?.focus();
		});
		await page.waitForTimeout(50);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Inbox settings");
		expect(await page.locator(".gx-ib-item.gx-active").count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("e archives the selected message and advances to the next one", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 615 } });
		await openInbox(page);
		const before = await page.locator(".gx-ib-item").count();
		await page.keyboard.press("ArrowDown");
		const archived = await page.locator(".gx-ib-item.gx-active .gx-ib-subject").innerText();
		const statesBefore = await (await call("/gotham/api/v1/notifications")).json() as { data: { key: string; archived?: boolean; read?: boolean }[] };
		const sameSubject = (texts: string[]) => texts.filter((text) => text === archived).length;
		const subjectsBefore = sameSubject(await page.locator(".gx-ib-item .gx-ib-subject").allInnerTexts());
		await page.keyboard.press("e");
		await until(() => page.locator(".gx-ib-item").count(), before - 1);
		expect(sameSubject(await page.locator(".gx-ib-item .gx-ib-subject").allInnerTexts())).toBe(subjectsBefore - 1);
		const states = async () => (await (await call("/gotham/api/v1/notifications")).json() as { data: { key: string; archived?: boolean; read?: boolean }[] }).data;
		await until(async () => (await states()).filter((s) => s.archived && s.read).length, statesBefore.data.filter((s) => s.archived && s.read).length + 1);
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-ib-item").first().waitFor();
		expect(await page.locator(".gx-ib-item").count()).toBe(before - 1);
		await page.locator("button[aria-label='Inbox settings']").click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: "Archived" }).click();
		await until(async () => (await page.locator(".gx-ib-item .gx-ib-subject").allInnerTexts()).includes(archived), true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard archive advances focus to the next selected message", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "archive-focus-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	for (const text of ["first", "second"]) await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: `@root archive focus ${text}`, mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "archive-focus-watch" }).click();
		await page.locator(".gx-ib-open").first().click();
		const archive = page.getByRole("button", { name: "Archive", exact: true });
		await archive.focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-ib-item.gx-active").first().waitFor();
		expect(await page.evaluate(() => document.activeElement?.matches(".gx-ib-open"))).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard archive of the last feed message returns focus to a stable control", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "archive-last-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root archive last", mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "archive-last-watch" }).click();
		await page.locator(".gx-ib-open").first().click();
		const archive = page.getByRole("button", { name: "Archive", exact: true });
		await archive.focus();
		await page.keyboard.press("Enter");
		await page.getByText("No message selected").waitFor();
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim() === "Group by")).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("toolbar archive does not steal focus moved before the handoff", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "archive-toolbar-focus", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root archive this alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "archive-toolbar-focus" }).click();
		await page.locator(".gx-ib-open").click();
		const archive = page.getByRole("button", { name: "Archive", exact: true });
		await archive.evaluate((button) => {
			button.focus();
			button.click();
			document.querySelector<HTMLButtonElement>('button[aria-label="Inbox settings"]')?.focus();
			return new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		});
		await page.getByText("No message selected").waitFor();
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Inbox settings");
	} finally {
		await browser.close();
	}
}, 240_000);

test("triage shortcuts preserve keyboard focus when rows or detail unmount", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "archive-shortcut-focus", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	for (const text of ["first", "second", "third"]) await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: `@root ${text}`, mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch({ args: ["--enable-features=NetworkServiceInProcess"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "archive-shortcut-focus" }).click();
		await page.getByRole("button", { name: /^Filters/ }).click();
		await page.getByRole("button", { name: "Unread only" }).click();
		await page.keyboard.press("Escape");
		await page.locator(".bp6-popover-content").waitFor({ state: "detached" });
		await page.locator(".gx-ib-open").first().click();
		await page.keyboard.press("Escape");
		await page.getByText("No message selected").waitFor();
		await until(() => page.evaluate(() => document.activeElement?.textContent?.trim()), "Group by");
		await page.getByRole("button", { name: /^Filters/ }).click();
		await page.getByRole("button", { name: "Unread only" }).click();
		await page.keyboard.press("Escape");
		await page.locator(".bp6-popover-content").waitFor({ state: "detached" });
		await page.locator(".gx-ib-open").first().click();
		await page.getByRole("button", { name: "Open in Chat" }).focus();
		await page.keyboard.press("Escape");
		await page.getByText("No message selected").waitFor();
		await until(() => page.evaluate(() => document.activeElement?.matches(".gx-ib-open")), true);
		await page.locator(".gx-ib-open").first().click();
		await page.evaluate(() => {
			const row = document.querySelector<HTMLElement>(".gx-ib-open");
			row?.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true, cancelable: true }));
			document.querySelector<HTMLElement>("button[aria-label='Inbox settings']")?.focus();
		});
		await page.waitForTimeout(50);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Inbox settings");
		await page.locator(".gx-ib-open").first().click();
		await page.keyboard.press("s");
		await page.keyboard.press("e");
		await page.locator(".gx-ib-open[aria-current='true']").waitFor();
		await until(() => page.evaluate(() => document.activeElement?.matches(".gx-ib-open[aria-current='true']")), true);
		await page.keyboard.press("e");
		await page.getByText("No message selected").waitFor();
		await until(() => page.evaluate(() => document.activeElement?.textContent?.trim()), "Group by");
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Starred$/ }).click();
		await page.locator(".gx-ib-open", { hasText: "archive-shortcut-focus" }).click();
		await page.keyboard.press("s");
		await page.getByText("No message selected").waitFor();
		await until(() => page.evaluate(() => document.activeElement?.textContent?.trim()), "Group by");
	} finally {
		await browser.close();
	}
}, 240_000);

test("s stars and u marks unread from the keyboard", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 615 } });
		await openInbox(page);
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("s");
		await until(() => page.locator(".gx-ib-item.gx-active .gx-ib-star").count(), 1);
		await page.keyboard.press("u");
		await until(() => page.locator(".gx-ib-item.gx-active .gx-ib-unread").count(), 1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("right-clicking a message opens a context menu with archive and star actions", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 615 } });
		await openInbox(page);
		const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "context-action-watch", kind: "channel" }) }).then((r) => r.json());
		await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
		await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root context action alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) });
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh", exact: true }).click();
		const row = page.locator(".gx-ib-item", { hasText: "context-action-watch" }).last();
		const subject = await row.locator(".gx-ib-subject").innerText();
		await row.click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Archive$/ }).waitFor();
		await page.locator(".bp6-menu-item", { hasText: /^Open in Chat$/ }).waitFor();
		await page.locator(".bp6-menu-item", { hasText: /^Star$/ }).click();
		await until(() => page.locator(".gx-ib-item", { hasText: subject }).locator(".gx-ib-star").count(), 1);
		await page.locator(".gx-ib-feed", { hasText: "context-action-watch" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Archive feed$/ }).click();
		await until(async () => (await page.locator(".gx-ib-item .gx-ib-subject").allInnerTexts()).some((t) => t.includes("context-action-watch")), false);
	} finally {
		await browser.close();
	}
}, 240_000);

test("message context toggles read state for one selected row", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const row = page.locator(".gx-ib-item").first();
		await row.locator(".gx-ib-open").click();
		await until(() => row.locator(".gx-ib-new").count(), 0);
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click();
		await until(() => row.locator(".gx-ib-unread").count(), 1);
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mark as read", exact: true }).click();
		await until(() => row.locator(".gx-ib-unread").count(), 0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("mark unread survives a reload after Chat has seen the mention", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "read-later", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const message = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root read later", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const seeChannel = async () => {
		const { seen } = await call("/gotham/api/users/me/prefs").then((r) => r.json());
		expect((await call("/gotham/api/users/me/prefs", { method: "PUT", body: JSON.stringify({ seen: { ...seen, [channel.id]: new Date().toISOString() } }) })).ok).toBe(true);
	};
	await seeChannel();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const row = page.locator(".gx-ib-item", { hasText: "read-later" });
		const unread = row.locator(".gx-ib-unread");
		await row.waitFor();
		expect(await unread.count()).toBe(0);
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click();
		await until(async () => (await call("/gotham/api/v1/notifications").then((r) => r.json())).data.some((n: { key: string; read: boolean }) => n.key === `message:${message.id}` && n.read === false), true);
		await page.reload({ waitUntil: "domcontentloaded" });
		await row.waitFor();
		expect(await unread.count()).toBe(1);
		await seeChannel();
		await page.reload({ waitUntil: "domcontentloaded" });
		await row.waitFor();
		expect(await unread.count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard context-menu key opens message and feed actions", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open").first().focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Archive", exact: true }).waitFor({ timeout: 5000 });
		expect(await page.getByRole("menuitem", { name: "Archive", exact: true }).count()).toBe(1);
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Archive", exact: true }).waitFor({ state: "detached" });
		await page.locator(".gx-ib-feed").first().focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Archive feed", exact: true }).waitFor({ timeout: 5000 });
		expect(await page.getByRole("menuitem", { name: "Archive feed", exact: true }).count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("muting a feed hides it from the combined views, persists in prefs and can be undone", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 615 } });
		await openInbox(page);
		const subjects = async () => await page.locator(".gx-ib-item .gx-ib-subject").allInnerTexts();
		const has = async (name: string) => (await subjects()).some((t) => t.includes(`#${name}`));
		expect(await has("south")).toBe(true);
		await page.locator(".gx-ib-feed", { hasText: "south" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Mute feed$/ }).click();
		await until(has.bind(null, "south"), false);
		const stored = async () => (await fetch(`${server.origin}/gotham/api/users/me/prefs`, { headers: { cookie } }).then((r) => r.json())).muted as string[];
		await until(stored, ["inbox:south"]);
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-ib-feed", { hasText: "south" }).waitFor();
		await until(has.bind(null, "south"), false);
		await page.locator(".gx-ib-feed", { hasText: "south" }).click();
		await until(has.bind(null, "south"), true);
		await page.locator(".gx-ib-feed", { hasText: "south" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Unmute feed$/ }).click();
		await until(stored, []);
		await page.locator(".gx-ib-view-name", { hasText: "All messages" }).click();
		await until(has.bind(null, "south"), true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("muting a selected feed clears the hidden message before keyboard triage", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "mute-selection-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const message = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root mute selection alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open", { hasText: "mute-selection-watch" }).click();
		const states = async () => (await (await call("/gotham/api/v1/notifications")).json()).data as { key: string; archived: boolean; read: boolean }[];
		await until(async () => (await states()).find((n) => n.key === `message:${message.id}`)?.read, true);
		const feed = page.locator(".gx-ib-feed", { hasText: "mute-selection-watch" });
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mute feed", exact: true }).click();
		await until(async () => (await (await call("/gotham/api/users/me/prefs")).json()).muted.includes("inbox:mute-selection-watch"), true);
		await page.getByText("No message selected").waitFor();
		await page.keyboard.press("e");
		expect((await states()).find((n) => n.key === `message:${message.id}`)?.archived).toBe(false);
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Unmute feed", exact: true }).click();
		await until(async () => (await (await call("/gotham/api/users/me/prefs")).json()).muted.includes("inbox:mute-selection-watch"), false);
		await feed.click();
		await page.locator(".gx-ib-open").first().click();
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mute feed", exact: true }).click();
		await until(async () => (await (await call("/gotham/api/users/me/prefs")).json()).muted.includes("inbox:mute-selection-watch"), true);
		await page.getByText("No message selected").waitFor();
		await page.keyboard.press("e");
		expect((await states()).find((n) => n.key === `message:${message.id}`)?.archived).toBe(false);
	} finally {
		await browser.close();
	}
}, 240_000);

test("moving a selected feed into a channel keeps its selected message active", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "move-selection-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const message = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root move selection alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open", { hasText: "move-selection-watch" }).click();
		await page.locator(".gx-ib-feed", { hasText: "move-selection-watch" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: "Move to channel" }).hover();
		await page.locator(".bp6-menu-item", { hasText: /^New channel\.\.\.$/ }).click();
		await page.getByLabel("Channel name").fill("Selection Ops");
		await page.getByRole("button", { name: "Create" }).click();
		await until(async () => {
			const { feedChannels } = await (await call("/gotham/api/users/me/prefs")).json();
			return feedChannels?.["move-selection-watch"];
		}, "Selection Ops");
		await page.getByRole("dialog", { name: "New channel" }).waitFor({ state: "hidden" });
		expect(await page.locator(".gx-ib-item.gx-active", { hasText: "move-selection-watch" }).count()).toBe(1);
		await page.getByRole("button", { name: "Archive", exact: true }).click();
		const states = async () => (await (await call("/gotham/api/v1/notifications")).json()).data as { key: string; archived: boolean }[];
		await until(async () => (await states()).find((n) => n.key === `message:${message.id}`)?.archived, true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("moving a feed into a new channel regroups the sidebar and persists per user", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 615 } });
		await openInbox(page);
		const target = (await page.locator(".gx-ib-feed .gx-ib-view-name").allInnerTexts()).find((t) => ["north", "south", "east"].includes(t)) ?? "";
		expect(target).not.toBe("");
		const groupNames = async () => await page.locator(".gx-ib-group-head .gx-ib-view-name").allInnerTexts();
		expect(await groupNames()).not.toContain("Maritime");
		const stored = async (): Promise<Record<string, string>> => (await (await call("/gotham/api/users/me/prefs")).json()).feedChannels ?? {};
		const existing = await stored();
		await page.locator(".gx-ib-feed", { hasText: target }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: "Move to channel" }).hover();
		await page.locator(".bp6-menu-item", { hasText: /^New channel\.\.\.$/ }).click();
		await page.getByLabel("Channel name").fill("Maritime");
		await page.getByRole("button", { name: "Create" }).click();
		await until(async () => (await groupNames()).includes("Maritime"), true);
		await until(stored, { ...existing, [target]: "Maritime" });
		const under = async (label: string) => {
			const group = page.locator(".gx-ib-group").filter({ has: page.locator(".gx-ib-group-head", { hasText: label }) });
			return await group.locator(".gx-ib-feed .gx-ib-view-name").allInnerTexts();
		};
		await until(async () => (await under("Maritime")).includes(target), true);
		await until(async () => (await under("Chat feeds")).includes(target), false);
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-ib-group-head", { hasText: "Maritime" }).waitFor();
		await until(async () => (await under("Maritime")).includes(target), true);
		await page.locator(".gx-ib-feed", { hasText: target }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Remove from channel$/ }).click();
		await until(stored, existing);
		await until(async () => (await groupNames()).includes("Maritime"), false);
		await until(async () => (await under("Chat feeds")).includes(target), true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("open in app lands on the board with the assigned card open and on the mentioned message", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 615 } });
		await openInbox(page);
		await page.locator(".gx-ib-view-name", { hasText: "Requests" }).click();
		const card = page.locator(".gx-ib-open", { hasText: "Confirm vessel identity" });
		await card.waitFor();
		await card.click();
		await page.getByRole("button", { name: "Open in Workbench" }).click();
		await page.waitForLoadState("networkidle");
		expect(new URL(page.url()).searchParams.get("board")).toBe(boardId);
		await page.locator(".gx-wb-entity").first().waitFor();
		await until(async () => (await page.locator("body").innerText()).includes("Maritime watch"), true);
		await until(async () => (await page.locator(".gx-wb-entity-text").first().innerText()).includes("Confirm vessel identity"), true);
		const untypedBoard = await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: "Untyped watch", cards: [{ id: "card-untyped", title: "Review untyped report", stage: "doing", priority: 2, checks: [false, false, false, false], assignee: meId, created: new Date().toISOString(), log: [{ at: new Date().toISOString(), text: "Created" }] }] }) }).then((r) => r.json());
		await page.goto(`${server.origin}/workspace/inboxApp`, { waitUntil: "networkidle" });
		await page.locator(".gx-ib-view-name", { hasText: "Requests" }).click();
		const untyped = page.locator(".gx-ib-open", { hasText: "Review untyped report" });
		await untyped.waitFor();
		await untyped.click();
		await page.getByRole("button", { name: "Open in Workbench" }).click();
		await page.waitForLoadState("networkidle");
		expect(new URL(page.url()).searchParams.get("board")).toBe(untypedBoard.id);
		expect(new URL(page.url()).searchParams.get("card")).toBe("card-untyped");
		await page.locator(".gx-wb-entity").first().waitFor();
		await until(async () => (await page.locator(".gx-wb-entity-text").first().innerText()).includes("Review untyped report"), true);
		await page.goto(`${server.origin}/workspace/inboxApp`, { waitUntil: "networkidle" });
		await page.locator(".gx-ib-view-name", { hasText: "High priority topics" }).click();
		const mention = page.locator(".gx-ib-open").first();
		await mention.waitFor();
		await mention.click();
		await page.getByRole("button", { name: "Open in Chat" }).click();
		await page.waitForLoadState("networkidle");
		const params = new URL(page.url()).searchParams;
		expect(params.get("channel")).toBeTruthy();
		expect(params.get("message")).toBeTruthy();
	} finally {
		await browser.close();
	}
}, 240_000);

test("shared artifact alerts open the saved item in its app", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		for (const [kind, label, path, param, data] of [
			["maps", "Map", "gaiaHomeApp", "map", {}],
			["graphs", "Graph", "graph", "graph", {}],
			["decks", "Deck", "slidesHomeApp", "deck", {}],
			["sheets", "Sheet", "sheets", "sheet", { objectType: "airports" }],
		] as const) {
			const title = `Shared operations ${label.toLowerCase()}`;
			const response = await asAuthor(`/gotham/api/v1/${kind}`, { method: "POST", body: JSON.stringify({ ...data, title }) });
			expect(response.ok).toBe(true);
			const { id } = await response.json();
			await openInbox(page);
			await page.getByRole("button", { name: /Shared with me/ }).click();
			await page.getByRole("button", { name: new RegExp(title) }).click();
			const [item] = await Promise.all([
				page.waitForResponse((r) => new URL(r.url()).pathname === `/gotham/api/v1/${kind}/${id}`, { timeout: 60_000 }),
				page.getByRole("button", { name: `Open in ${label}`, exact: true }).click(),
			]);
			const destination = new URL(page.url());
			expect(destination.pathname).toBe(`/workspace/${path}`);
			expect(destination.searchParams.get(param)).toBe(id);
			expect(item.ok()).toBe(true);
		}
	} finally {
		await browser.close();
	}
}, 240000);

test("e in the archived view moves the message back to the inbox and advances", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 615 } });
		await openInbox(page);
		const subjects = async () => await page.locator(".gx-ib-item .gx-ib-subject").allInnerTexts();
		await page.keyboard.press("ArrowDown");
		const first = await page.locator(".gx-ib-item.gx-active .gx-ib-subject").innerText();
		await page.keyboard.press("e");
		await page.keyboard.press("e");
		await page.locator("button[aria-label='Inbox settings']").click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: "Archived" }).click();
		await until(async () => (await subjects()).includes(first), true);
		const archivedBefore = (await subjects()).length;
		await page.locator(".gx-ib-item", { hasText: first }).first().click();
		await page.keyboard.press("e");
		await until(async () => (await subjects()).length, archivedBefore - 1);
		const active = page.locator(".gx-ib-item.gx-active");
		if (archivedBefore > 1) await until(() => active.count(), 1);
		await page.locator(".gx-ib-view-name", { hasText: "All messages" }).click();
		await until(async () => (await subjects()).includes(first), true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("moving an unread archived alert back to Inbox preserves unread state", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "restore-unread-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const message = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root restore unread alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const states = async () => (await (await call("/gotham/api/v1/notifications")).json()).data as { key: string; archived: boolean; read: boolean }[];
	const state = async () => (await states()).find((item) => item.key === `message:${message.id}`);
	const browser = await chromium.launch({ args: ["--enable-features=NetworkServiceInProcess"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "restore-unread-watch" }).click();
		await page.locator(".gx-ib-open").first().click();
		await page.getByRole("button", { name: "Archive", exact: true }).click();
		await until(async () => (await state())?.archived, true);
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Archived$/ }).click();
		await page.locator(".gx-ib-open", { hasText: "restore-unread-watch" }).click();
		await page.getByRole("button", { name: "Mark as unread" }).click();
		await until(async () => (await state())?.read, false);
		await page.getByRole("button", { name: "Move to inbox" }).click();
		await until(async () => (await state())?.archived, false);
		expect((await state())?.read).toBe(false);
		await page.locator(".gx-ib-view-name", { hasText: "All messages" }).click();
		await page.locator(".gx-ib-open", { hasText: "restore-unread-watch" }).waitFor();
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-ib-open", { hasText: "restore-unread-watch" }).waitFor();
		expect((await state())?.read).toBe(false);
		expect(await page.locator(".gx-ib-open", { hasText: "restore-unread-watch" }).locator(".gx-ib-unread").count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("dragging a feed onto a channel header moves it there and dragging it back clears it", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 900 } });
		await openInbox(page);
		const seed = "drag-a";
		const dragged = "drag-b";
		const stored = async () => (await (await call("/gotham/api/users/me/prefs")).json()).feedChannels ?? {};
		const existing = await stored();
		for (const name of [seed, dragged]) {
			const channel = await call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name, kind: "channel" }) }).then((r) => r.json());
			await call(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
			await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: `@root alert in ${name}`, mentions: [{ type: "user", pk: meId, title: "Jess Fielder" }] }) });
		}
		await page.reload({ waitUntil: "networkidle" });
		for (const name of [seed, dragged]) await page.locator(".gx-ib-feed", { hasText: name }).waitFor();
		await page.locator(".gx-ib-feed", { hasText: seed }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: "Move to channel" }).hover();
		await page.locator(".bp6-menu-item", { hasText: /^New channel\.\.\.$/ }).click();
		await page.getByLabel("Channel name").fill("Ops");
		await page.getByRole("button", { name: "Create" }).click();
		const header = page.locator(".gx-ib-group-head", { hasText: "Ops" });
		await header.waitFor();
		await until(stored, { ...existing, [seed]: "Ops" });
		await page.locator(".gx-ib-feed", { hasText: dragged }).dragTo(header);
		await until(stored, { ...existing, [seed]: "Ops", [dragged]: "Ops" });
		const under = async (label: string) => await page.locator(".gx-ib-group").filter({ has: page.locator(".gx-ib-group-head", { hasText: label }) }).locator(".gx-ib-feed .gx-ib-view-name").allInnerTexts();
		await until(async () => (await under("Ops")).includes(dragged), true);
		await page.locator(".gx-ib-feed", { hasText: dragged }).dragTo(page.locator(".gx-ib-group-head", { hasText: "Chat feeds" }));
		await until(stored, { ...existing, [seed]: "Ops" });
		await until(async () => (await under("Chat feeds")).includes(dragged), true);
		await page.locator(".gx-ib-feed", { hasText: seed }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Remove from channel$/ }).click();
		await until(stored, existing);
	} finally {
		await browser.close();
	}
}, 240_000);

test("by feed groups messages under their actual feed names without dropping any rows", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const total = await page.locator(".gx-ib-item").count();
		await page.getByRole("button", { name: "Group by", exact: true }).click();
		expect(await page.getByRole("menuitem", { name: "No groups", exact: true }).count()).toBe(1);
		expect(await page.getByRole("menuitem", { name: "By feed", exact: true }).count()).toBe(1);
		await page.getByRole("menuitem", { name: "By feed", exact: true }).click();
		await page.getByRole("button", { name: "Group by", exact: true }).waitFor();
		const labels = await page.locator(".gx-ib-section").allInnerTexts();
		expect(labels.length).toBeGreaterThan(1);
		expect(labels).toContain("Workbench");
		expect(labels).not.toContain("Chat feeds");
		expect(await page.locator(".gx-ib-item").count()).toBe(total);
		for (const section of await page.locator(".gx-ib-items ul").all()) {
			const label = await section.locator(".gx-ib-section").innerText();
			await section.locator(".gx-ib-open").first().click();
			expect(await page.locator(".gx-ib-detail dd").last().innerText()).toBe(label);
		}
		await page.keyboard.press("Home");
		await page.locator(".gx-ib-items .gx-ib-open").first().click();
		const displayed = await page.locator(".gx-ib-subject").allInnerTexts();
		for (let i = 1; i < displayed.length; i++) {
			await page.keyboard.press("ArrowDown");
			expect(await page.locator(".gx-ib-item.gx-active .gx-ib-subject").innerText()).toBe(displayed[i]);
		}
		await page.locator(".gx-ib-items .gx-ib-open").first().click();
		await page.keyboard.press("e");
		await until(() => page.locator(".gx-ib-item").count(), total - 1);
		expect(await page.locator(".gx-ib-item.gx-active .gx-ib-subject").innerText()).toBe(displayed[1]);
		await page.getByRole("button", { name: "Group by", exact: true }).click();
		await page.getByRole("menuitem", { name: "No groups", exact: true }).click();
		expect(await page.locator(".gx-ib-section").count()).toBe(0);
		expect(await page.locator(".gx-ib-item").count()).toBe(total - 1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("switching sidebar views clears selection so shortcuts cannot mutate a hidden message", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.getByRole("button", { name: /High priority topics/ }).click();
		await page.locator(".gx-ib-item").first().locator(".gx-ib-open").click();
		const original = await page.locator(".gx-ib-item.gx-active .gx-ib-subject").innerText();
		await page.getByRole("button", { name: /Requests/ }).click();
		expect(await page.locator(".gx-ib-item.gx-active").count()).toBe(0);
		expect(await page.getByRole("heading", { name: original }).count()).toBe(0);
		await page.keyboard.press("e");
		await page.getByRole("button", { name: /High priority topics/ }).click();
		expect(await page.locator(".gx-ib-item", { hasText: original }).count()).toBe(1);
		await page.locator(".gx-ib-item", { hasText: original }).locator(".gx-ib-open").click();
		const feed = await page.locator(".gx-ib-detail dd").last().innerText();
		await page.locator(".gx-ib-feed", { hasText: feed }).first().click();
		expect(await page.locator(".gx-ib-item.gx-active").count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("watch object and linked object links navigate in place without reloading the shell", async () => {
	const browser = await chromium.launch({ args: ["--enable-features=NetworkServiceInProcess"] });
	try {
		const sub = await call("/gotham/api/v1/subscriptions", { method: "POST", body: JSON.stringify({ alertType: "object", title: "Inplace airport watch", objectType: "airports", primaryKey: "LHR" }) });
		expect(sub.ok).toBe(true);
		const mod = await call("/api/v2/ontologies/fossantir/actions/modify-airports/apply", { method: "POST", body: JSON.stringify({ parameters: { objectRid: "LHR", city: "Harbor spa" } }) });
		expect(mod.ok).toBe(true);
		await until(async () => {
			const { data } = await (await call("/gotham/api/v1/inboxmessages")).json();
			return data.some((item: { feed: string }) => item.feed === "Inplace airport watch");
		}, true);
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.evaluate(() => {
			(window as unknown as { __inboxShell?: string }).__inboxShell = "intact";
		});
		await page.locator(".gx-ib-item", { hasText: "Inplace airport watch" }).first().locator(".gx-ib-open").click();
		await page.getByRole("link", { name: "Open object" }).click();
		await page.waitForURL(/\/workspace\/dossier\?object=airports%2FLHR/);
		expect(await page.evaluate(() => (window as unknown as { __inboxShell?: string }).__inboxShell)).toBe("intact");
		await page.goBack();
		await page.locator(".gx-ib-item", { hasText: "Inplace airport watch" }).first().locator(".gx-ib-open").click();
		const properties = page.getByRole("tab", { name: "Properties", exact: true });
		await properties.focus();
		const subject = await page.locator(".gx-ib-detail h2").innerText();
		await page.keyboard.press("ArrowDown");
		expect(await page.locator(".gx-ib-detail h2").innerText()).toBe(subject);
		await page.keyboard.press("Enter");
		await page.locator(".gx-ib-watch-history").waitFor();
		expect(await page.getByRole("tab", { name: /^History/ }).getAttribute("aria-selected")).toBe("true");
		await page.getByRole("tab", { name: "Linked objects", exact: true }).click();
		const firstLink = page.locator(".gx-ib-watch-links a").first();
		await firstLink.waitFor();
		await firstLink.click();
		await page.waitForURL(/\/workspace\/dossier\?object=/);
		expect(await page.evaluate(() => (window as unknown as { __inboxShell?: string }).__inboxShell)).toBe("intact");
	} finally {
		await browser.close();
	}
}, 240_000);

test("deleted watch alerts cannot be opened through shortcut, double click or context menu", async () => {
	const browser = await chromium.launch();
	try {
		const action = async (name: string, parameters: unknown) => {
			const response = await call(`/api/v2/ontologies/fossantir/actions/${name}-airports/apply`, { method: "POST", body: JSON.stringify({ parameters }) });
			expect(response.ok).toBe(true);
		};
		await action("create", { code: "INBOXDELETE", city: "Harbor", lat: 20, lon: 20 });
		const subscription = await call("/gotham/api/v1/subscriptions", { method: "POST", body: JSON.stringify({ alertType: "object", title: "Deleted airport watch", objectType: "airports", primaryKey: "INBOXDELETE" }) });
		expect(subscription.ok).toBe(true);
		await action("delete", { objectRid: "INBOXDELETE" });
		await until(async () => {
			const { data } = await (await call("/gotham/api/v1/inboxmessages")).json();
			return data.some((item: { transition: string; feed: string }) => item.transition === "delete" && item.feed === "Deleted airport watch");
		}, true);
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const row = page.locator(".gx-ib-item", { hasText: "Deleted airport watch" });
		await row.locator(".gx-ib-open").click();
		expect(await page.getByRole("button", { name: "Object deleted" }).isDisabled()).toBe(true);
		await page.keyboard.press("Enter");
		expect(new URL(page.url()).pathname).toBe("/workspace/inboxApp");
		await row.locator(".gx-ib-open").dblclick();
		expect(new URL(page.url()).pathname).toBe("/workspace/inboxApp");
		await row.click({ button: "right" });
		expect(await page.getByRole("menuitem", { name: "Object deleted" }).getAttribute("aria-disabled")).toBe("true");
	} finally {
		await browser.close();
	}
}, 240_000);

test("archiving a feed clears its selected message so keyboard triage cannot restore a hidden alert", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "bulk-archive-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const message = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root bulk archive alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open", { hasText: "bulk-archive-watch" }).click();
		await page.locator(".gx-ib-feed", { hasText: "bulk-archive-watch" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Archive feed", exact: true }).click();
		await until(() => page.locator(".gx-ib-open", { hasText: "bulk-archive-watch" }).count(), 0);
		await until(() => page.getByText("No message selected", { exact: true }).count(), 1);
		await page.keyboard.press("e");
		const states = async () => (await (await call("/gotham/api/v1/notifications")).json()).data as { key: string; archived: boolean; read: boolean }[];
		await until(async () => (await states()).some((n) => n.key === `message:${message.id}` && n.archived && n.read), true);
		await page.reload({ waitUntil: "networkidle" });
		expect(await page.locator(".gx-ib-open", { hasText: "bulk-archive-watch" }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("feed read actions leave archived messages unchanged", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "archived-feed-read-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const archivedMessage = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root archived feed read", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "archived-feed-read-watch" }).click();
		await page.locator(".gx-ib-open").first().click();
		await page.getByRole("button", { name: "Archive", exact: true }).click();
		const states = async () => (await (await call("/gotham/api/v1/notifications")).json()).data as { key: string; archived: boolean; read: boolean }[];
		await until(async () => (await states()).some((s) => s.key === `message:${archivedMessage.id}` && s.archived && s.read), true);
		const visibleMessage = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root visible feed read", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-ib-feed", { hasText: "archived-feed-read-watch" }).click();
		await page.locator(".gx-ib-open").first().click();
		await until(async () => (await states()).find((s) => s.key === `message:${visibleMessage.id}`)?.read, true);
		const feed = page.locator(".gx-ib-feed", { hasText: "archived-feed-read-watch" });
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mark feed as unread", exact: true }).click();
		await until(async () => (await states()).some((s) => s.key === `message:${visibleMessage.id}` && !s.archived && !s.read), true);
		expect((await states()).find((s) => s.key === `message:${archivedMessage.id}`)?.read).toBe(true);
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mark feed as read", exact: true }).click();
		await until(async () => (await states()).find((s) => s.key === `message:${visibleMessage.id}`)?.read, true);
		expect((await states()).find((s) => s.key === `message:${archivedMessage.id}`)?.read).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("message context mark feed read leaves archived alerts unread", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "context-feed-read-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const archivedMessage = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root context archived message", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "context-feed-read-watch" }).click();
		await page.locator(".gx-ib-open").first().click();
		await page.getByRole("button", { name: "Archive", exact: true }).click();
		const states = async () => (await (await call("/gotham/api/v1/notifications")).json()).data as { key: string; archived: boolean; read: boolean }[];
		await until(async () => (await states()).some((s) => s.key === `message:${archivedMessage.id}` && s.archived && s.read), true);
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Archived$/ }).click();
		await page.locator(".gx-ib-open", { hasText: "context-feed-read-watch" }).first().click();
		await page.getByRole("button", { name: "Mark as unread" }).click();
		await until(async () => (await states()).find((s) => s.key === `message:${archivedMessage.id}`)?.read, false);
		const visibleMessage = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root context visible message", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-ib-feed", { hasText: "context-feed-read-watch" }).click();
		await page.locator(".gx-ib-item").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mark context-feed-read-watch as read", exact: true }).click();
		await until(async () => (await states()).find((s) => s.key === `message:${visibleMessage.id}`)?.read, true);
		expect((await states()).find((s) => s.key === `message:${archivedMessage.id}`)?.read).toBe(false);
	} finally {
		await browser.close();
	}
}, 240_000);

test("refresh hides detail and shortcuts when the selected message was archived elsewhere", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "refresh-archive-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const message = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root refresh remote archive", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open", { hasText: "refresh-archive-watch" }).click();
		const states = async () => (await (await call("/gotham/api/v1/notifications")).json()).data as { id: string; key: string; archived: boolean; read: boolean; starred: boolean }[];
		let stateId = "";
		await until(async () => {
			const row = (await states()).find((s) => s.key === `message:${message.id}`);
			stateId = row?.id ?? "";
			return Boolean(row?.read);
		}, true);
		await call(`/gotham/api/v1/notifications/${stateId}`, { method: "PUT", body: JSON.stringify({ key: `message:${message.id}`, read: true, starred: false, archived: true }) });
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh", exact: true }).click();
		await until(() => page.locator(".gx-ib-open", { hasText: "refresh-archive-watch" }).count(), 0);
		expect(await page.getByText("No message selected").count()).toBe(1);
		await page.keyboard.press("e");
		expect((await states()).find((s) => s.key === `message:${message.id}`)?.archived).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("a pending archive all does not clear a later selection in another feed", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "pending-archive-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root pending archive alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch();
	let release = () => {};
	const gate = new Promise<void>((resolve) => { release = resolve; });
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "pending-archive-watch" }).click();
		await Promise.all([
			page.waitForResponse((r) => r.url().includes("/gotham/api/v1/notifications") && r.request().method() !== "GET"),
			page.locator(".gx-ib-open").click(),
		]);
		await page.route("**/gotham/api/v1/notifications/**", async (route) => {
			if (route.request().method() !== "PUT") return route.continue();
			const response = await route.fetch();
			await gate;
			await route.fulfill({ response });
		});
		await page.getByRole("button", { name: "List actions" }).click();
		const saved = page.waitForResponse((r) => r.url().includes("/gotham/api/v1/notifications/") && r.request().method() === "PUT");
		await page.getByRole("menuitem", { name: "Archive all", exact: true }).click();
		await page.locator(".gx-ib-view-name", { hasText: /^All messages$/ }).click();
		await page.locator(".gx-ib-open").first().click();
		const subject = await page.locator(".gx-ib-detail h2").innerText();
		release();
		await saved;
		await page.waitForTimeout(200);
		expect(await page.locator(".gx-ib-detail h2").innerText()).toBe(subject);
	} finally {
		release();
		await browser.close();
	}
}, 240_000);

test("archiving a starred message keeps selection when the message remains in the starred list", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open").first().click();
		const subject = await page.locator(".gx-ib-detail h2").innerText();
		const star = page.getByRole("button", { name: "Star", exact: true });
		if (await star.count()) await star.click();
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Starred$/ }).click();
		const target = page.locator(".gx-ib-open", { hasText: subject }).first();
		await target.click();
		const total = await page.locator(".gx-ib-item").count();
		await Promise.all([
			page.waitForResponse((r) => r.url().includes("/gotham/api/v1/notifications") && r.request().postDataJSON()?.archived === true),
			page.getByRole("button", { name: "Archive", exact: true }).click(),
		]);
		await page.getByRole("button", { name: "Move to inbox", exact: true }).waitFor();
		expect(await page.locator(".gx-ib-detail h2").innerText()).toBe(subject);
		expect(await page.locator(".gx-ib-item").count()).toBe(total);
		expect(await page.locator(".gx-ib-item.gx-active .gx-ib-subject").innerText()).toBe(subject);
		await page.reload({ waitUntil: "networkidle" });
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Starred$/ }).click();
		await page.locator(".gx-ib-open", { hasText: subject }).first().click();
		await page.getByRole("button", { name: "Move to inbox", exact: true }).waitFor();
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard archive in Starred retains focus on the available inverse action", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "starred-focus-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root starred focus alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "starred-focus-watch" }).click();
		await page.locator(".gx-ib-open").first().click();
		await page.getByRole("button", { name: "Star", exact: true }).click();
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Starred$/ }).click();
		await page.locator(".gx-ib-open", { hasText: "starred-focus-watch" }).click();
		const archive = page.getByRole("button", { name: "Archive", exact: true });
		await archive.focus();
		await page.keyboard.press("Enter");
		const inverse = page.getByRole("button", { name: "Move to inbox", exact: true });
		await inverse.waitFor();
		expect(await inverse.evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("unstarring in Starred moves selection off the removed alert", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "unstar-selection-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const message = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root unstar selection alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const row = page.locator(".gx-ib-open", { hasText: "unstar-selection-watch" });
		await row.click();
		await page.getByRole("button", { name: "Star", exact: true }).click();
		const states = async () => (await (await call("/gotham/api/v1/notifications")).json()).data as { key: string; starred: boolean; archived: boolean }[];
		await until(async () => (await states()).find((s) => s.key === `message:${message.id}`)?.starred, true);
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Starred$/ }).click();
		await row.click();
		await page.keyboard.press("s");
		await until(() => page.locator(".gx-ib-open", { hasText: "unstar-selection-watch" }).count(), 0);
		expect(await page.locator(".gx-ib-detail h2", { hasText: "unstar-selection-watch" }).count()).toBe(0);
		await page.keyboard.press("e");
		expect((await states()).find((s) => s.key === `message:${message.id}`)?.archived).toBe(false);
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard context Archive returns focus after removing the final row", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "context-archive-focus", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root context archive focus", mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "context-archive-focus" }).click();
		const row = page.locator(".gx-ib-open");
		await row.click();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Archive", exact: true }).focus();
		await page.keyboard.press("Enter");
		await row.waitFor({ state: "detached" });
		await until(() => page.evaluate(() => document.activeElement?.textContent?.trim()), "Group by");
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard context Archive preserves deliberate focus and ignores repeated Enter", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "context-archive-repeat", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	for (const text of ["first", "second"]) await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: `@root context archive ${text}`, mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "context-archive-repeat" }).click();
		await page.locator(".gx-ib-open").first().click();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Archive", exact: true }).focus();
		await pressPaused(page, "Enter", "Enter");
		await page.clock.resume();
		await until(() => page.locator(".gx-ib-open").count(), 1);
		await until(() => page.locator(".gx-ib-open").evaluate((node) => node === document.activeElement), true);
		expect(await page.locator(".gx-ib-item.gx-active").count()).toBe(1);
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Archive", exact: true }).focus();
		await page.keyboard.press("Enter");
		const settings = page.getByRole("button", { name: "Inbox settings" });
		await settings.focus();
		await until(() => page.locator(".gx-ib-open").count(), 0);
		expect(await settings.evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("accepted context Archive completes when its row is immediately reopened", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const rows = await page.locator(".gx-ib-open").count();
		await page.locator(".gx-ib-open").first().click();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Archive", exact: true }).focus();
		await pressPaused(page, "Enter", "Shift+F10");
		await page.clock.resume();
		await until(() => page.locator(".gx-ib-open").count(), rows - 1);
		expect(await page.getByRole("menuitem", { name: "Archive", exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("accepted context Archive persists when switching to a disjoint view during close", async () => {
	const board = await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: "Switch watch", cards: [{ id: "card-switch", title: "Archive during view switch", stage: "doing", priority: 2, checks: [false, false, false, false], assignee: meId, created: new Date().toISOString(), log: [{ at: new Date().toISOString(), text: "Created" }] }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-view-name", { hasText: /^Requests$/ }).click();
		const row = page.locator(".gx-ib-open", { hasText: "Archive during view switch" });
		await row.click();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Archive", exact: true }).focus();
		await page.evaluate(() => {
			(document.activeElement as HTMLElement).click();
			const view = [...document.querySelectorAll<HTMLButtonElement>(".gx-ib-view")].find((node) => node.textContent?.includes("High priority topics"));
			view?.focus();
			view?.click();
		});
		await until(async () => {
			const { data } = await (await call("/gotham/api/v1/notifications")).json();
			return data.some((item: { key: string; archived: boolean }) => item.key === `card:${board.id}:card-switch` && item.archived);
		}, true);
		await page.locator(".gx-ib-view-name", { hasText: /^Requests$/ }).click();
		expect(await row.count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("deferred context Archive preserves a newer message selection", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "context-archive-selection", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	for (const text of ["first", "second", "third"]) await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: `@root archive selection ${text}`, mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-feed", { hasText: "context-archive-selection" }).click();
		await page.locator(".gx-ib-open").nth(1).click();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Archive", exact: true }).evaluate((item) => {
			item.focus();
			item.click();
			const first = document.querySelector<HTMLButtonElement>(".gx-ib-open");
			first?.focus();
			first?.click();
		});
		await until(() => page.locator(".gx-ib-open").count(), 2);
		expect(await page.locator(".gx-ib-message").innerText()).toBe("@root archive selection third");
		expect(await page.locator(".gx-ib-open").first().evaluate((node) => node === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-ib-item").last().locator(".gx-ib-unread").count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard context Unstar returns focus after removing the Starred row", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "context-unstar-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root context unstar alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open", { hasText: "context-unstar-watch" }).click();
		await page.getByRole("button", { name: "Star", exact: true }).click();
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Starred$/ }).click();
		const row = page.locator(".gx-ib-item", { hasText: "context-unstar-watch" });
		await row.locator(".gx-ib-open").focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Unstar", exact: true }).focus();
		await page.keyboard.press("Enter");
		await row.waitFor({ state: "detached" });
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim() === "Group by")).toBe(true);
		expect(await page.locator(".gx-ib-item", { hasText: "context-unstar-watch" }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("repeated Enter during closing context Unstar only applies once", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "repeat-unstar-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const message = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root repeat unstar alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open", { hasText: "repeat-unstar-watch" }).click();
		await page.getByRole("button", { name: "Star", exact: true }).click();
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Starred$/ }).click();
		const row = page.locator(".gx-ib-item", { hasText: "repeat-unstar-watch" });
		await row.locator(".gx-ib-open").focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Unstar", exact: true }).focus();
		await pressPaused(page, "Enter", "Enter");
		await page.clock.resume();
		await row.waitFor({ state: "detached" });
		const state = async () => (await (await call("/gotham/api/v1/notifications")).json()).data as { key: string; starred: boolean }[];
		await until(async () => (await state()).find((n) => n.key === `message:${message.id}`)?.starred, false);
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard context Unstar does not steal focus moved during close", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "focus-preserved-unstar-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root preserve focused control", mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open", { hasText: "focus-preserved-unstar-watch" }).click();
		await page.getByRole("button", { name: "Star", exact: true }).click();
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Starred$/ }).click();
		const row = page.locator(".gx-ib-item", { hasText: "focus-preserved-unstar-watch" });
		await row.locator(".gx-ib-open").focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Unstar", exact: true }).focus();
		await page.keyboard.press("Enter");
		const settings = page.getByRole("button", { name: "Inbox settings" });
		await settings.focus();
		await row.waitFor({ state: "detached" });
		expect(await settings.evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("pointer context Unstar removes the Starred row immediately", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "pointer-unstar-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root pointer unstar alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open", { hasText: "pointer-unstar-watch" }).click();
		await page.getByRole("button", { name: "Star", exact: true }).click();
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Starred$/ }).click();
		const row = page.locator(".gx-ib-item", { hasText: "pointer-unstar-watch" });
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Unstar", exact: true }).click();
		await row.waitFor({ state: "detached" });
		expect(await row.count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard unstar returns focus to a stable Inbox control", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open").first().click();
		await page.getByRole("button", { name: "Star", exact: true }).click();
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Starred$/ }).click();
		await page.locator(".gx-ib-open").first().click();
		const unstar = page.getByRole("button", { name: "Unstar", exact: true });
		await unstar.focus();
		await page.keyboard.press("Enter");
		await page.getByText("No message selected").waitFor();
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim() === "Group by")).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("bulk archive preserves the selected row in Starred", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "starred-bulk-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const message = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root starred bulk alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const row = page.locator(".gx-ib-open", { hasText: "starred-bulk-watch" });
		await row.click();
		await page.getByRole("button", { name: "Star", exact: true }).click();
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Starred$/ }).click();
		await row.click();
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Archive all", exact: true }).click();
		expect(await row.getAttribute("aria-current")).toBe("true");
		await page.getByRole("button", { name: "Move to inbox", exact: true }).waitFor();
		await until(async () => {
			const { data } = await (await call("/gotham/api/v1/notifications")).json();
			return data.some((n: { key: string; starred: boolean; archived: boolean }) => n.key === `message:${message.id}` && n.starred && n.archived);
		}, true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape then immediate tab leaves the closing message context menu", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const row = page.locator(".gx-ib-item").first();
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Open in / }).first().focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await page.waitForTimeout(200);
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: /^Open in / }).first().waitFor();
		const star = page.getByRole("menuitem", { name: /^(Star|Unstar)$/, exact: true });
		const previous = await row.locator(".gx-ib-star").count();
		await star.click();
		await until(() => row.locator(".gx-ib-star").count(), previous ? 0 : 1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape then immediate tab leaves the closing feed context menu", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const feed = page.locator(".gx-ib-feed").first();
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: /^(Mute feed|Unmute feed)$/ }).focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await page.waitForTimeout(200);
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: /^(Mute feed|Unmute feed)$/ }).waitFor();
	} finally {
		await browser.close();
	}
}, 240_000);

test("held Space release after context dismissal does not reopen a message menu", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const row = page.locator(".gx-ib-open").first();
		await row.focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Archive", exact: true }).focus();
		await page.keyboard.down("Space");
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		await page.waitForTimeout(200);
		expect(await page.getByRole("menuitem", { name: "Archive", exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("held Space release after feed context dismissal does not activate its trigger", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const feed = page.locator(".gx-ib-feed").first();
		await feed.focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: /^(Mute feed|Unmute feed)$/ }).focus();
		await page.keyboard.down("Space");
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		await page.waitForTimeout(200);
		expect(await page.getByRole("menuitem", { name: "Archive feed", exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard feed submenu opens and dismisses without losing the feed", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const feed = page.locator(".gx-ib-feed").first();
		await feed.focus();
		await page.keyboard.press("Shift+F10");
		const move = page.getByRole("menuitem", { name: "Move to channel" });
		await move.focus();
		await page.keyboard.press("ArrowRight");
		const newChannel = page.getByRole("menuitem", { name: "New channel..." });
		await newChannel.waitFor();
		await page.keyboard.press("Escape");
		await newChannel.waitFor({ state: "detached" });
		expect(await page.locator(".gx-ib-feed").first().count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape then immediate enter does not activate a closing message action", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const row = page.locator(".gx-ib-item").first();
		const subject = await row.locator(".gx-ib-subject").innerText();
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Archive", exact: true }).focus();
		await pressPaused(page, "Escape", "Enter");
		await page.clock.resume();
		await page.waitForTimeout(200);
		expect(await page.locator(".gx-ib-subject", { hasText: subject }).count()).toBeGreaterThan(0);
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Archive", exact: true }).waitFor();
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape then immediate enter does not activate a closing feed action", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const feed = page.locator(".gx-ib-feed").first();
		const name = await feed.locator(".gx-ib-view-name").innerText();
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Archive feed", exact: true }).focus();
		await pressPaused(page, "Escape", "Enter");
		await page.clock.resume();
		await page.waitForTimeout(200);
		expect(await page.locator(".gx-ib-feed", { hasText: name }).count()).toBeGreaterThan(0);
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Archive feed", exact: true }).waitFor();
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard shortcuts yield while a message context menu is open", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.keyboard.press("ArrowDown");
		const row = page.locator(".gx-ib-item.gx-active");
		const subject = await row.locator(".gx-ib-subject").innerText();
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Archive", exact: true }).waitFor();
		await page.keyboard.press("e");
		await page.waitForTimeout(200);
		expect(await page.getByRole("menuitem", { name: "Archive", exact: true }).count()).toBe(1);
		expect(await page.locator(".gx-ib-item.gx-active .gx-ib-subject").innerText()).toBe(subject);
		expect(await page.locator(".gx-ib-item .gx-ib-subject").allInnerTexts()).toContain(subject);
	} finally {
		await browser.close();
	}
}, 240_000);

test("unread only keeps the selected message listed until the selection moves", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "unread-selection-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	for (const label of ["first", "second"]) {
		await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: `@root unread ${label}`, mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	}
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.getByRole("button", { name: /^Filters/ }).click();
		await page.getByRole("button", { name: "Unread only" }).click();
		await page.keyboard.press("Escape");
		const before = await page.locator(".gx-ib-item").count();
		expect(before).toBeGreaterThan(1);
		await page.locator(".gx-ib-open").first().click();
		const subject = await page.locator(".gx-ib-detail h2").innerText();
		const message = await page.locator(".gx-ib-detail .gx-ib-message").innerText();
		await page.waitForTimeout(400);
		expect(await page.locator(".gx-ib-item").count()).toBe(before);
		expect(await page.locator(".gx-ib-item.gx-active .gx-ib-subject").innerText()).toBe(subject);
		await page.locator(".gx-ib-open").nth(1).click();
		await until(() => page.locator(".gx-ib-item").count(), before - 1);
		expect(await page.locator(".gx-ib-detail .gx-ib-message").innerText()).not.toBe(message);
		const current = await page.locator(".gx-ib-detail h2").innerText();
		await page.keyboard.press("u");
		await until(() => page.locator(".gx-ib-item.gx-active.gx-ib-new").count(), 1);
		await page.keyboard.press("Escape");
		expect(await page.locator(".gx-ib-subject", { hasText: current }).count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("filtering a message out clears its detail and prevents hidden keyboard triage", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "filter-selected-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	const message = await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root filter selected alert", mentions: [{ type: "user", pk: meId, title: "root" }] }) }).then((r) => r.json());
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const target = page.locator(".gx-ib-item", { hasText: "filter-selected-watch" }).first();
		await target.locator(".gx-ib-open").click();
		const subject = await page.locator(".gx-ib-detail h2").innerText();
		const states = async () => (await (await call("/gotham/api/v1/notifications")).json()).data as { key: string; archived: boolean }[];
		await until(async () => (await states()).some((n) => n.key === `message:${message.id}`), true);
		await page.getByRole("button", { name: /^Filters/ }).click();
		await page.getByRole("textbox", { name: "Filter messages" }).fill("unlikely-filter-text-no-match");
		await page.keyboard.press("Escape");
		await page.getByText("No matching messages").waitFor();
		expect(await page.getByText("No message selected").count()).toBe(1);
		await page.keyboard.press("e");
		expect((await states()).find((s) => s.key === `message:${message.id}`)?.archived).toBe(false);
		expect(await page.locator(".gx-ib-detail h2", { hasText: subject }).count()).toBe(0);
		await page.getByRole("button", { name: /^Filters/ }).click();
		await page.getByRole("textbox", { name: "Filter messages" }).fill("");
		await page.keyboard.press("Escape");
		await page.locator(".gx-ib-open", { hasText: subject }).click();
		await page.getByRole("button", { name: /^Filters/ }).click();
		await page.getByRole("textbox", { name: "Filter messages" }).fill(subject.slice(0, 12));
		await page.keyboard.press("Escape");
		expect(await page.locator(".gx-ib-detail h2", { hasText: subject }).count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape then immediate tab leaves the closing settings popover", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByRole("menuitem", { name: "Hide read messages" }).focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await page.waitForTimeout(200);
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await page.waitForTimeout(200);
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByRole("menuitem", { name: "Hide read messages" }).click();
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByRole("menuitem", { name: "Show read messages", exact: true }).click();
	} finally {
		await browser.close();
	}
}, 240_000);

test("clearing filters from the keyboard returns focus to the filter box", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.getByRole("button", { name: /^Filters/ }).click();
		const box = page.getByRole("textbox", { name: "Filter messages" });
		await box.fill("north");
		const clear = page.getByRole("button", { name: "Clear filters", exact: true });
		await clear.focus();
		await page.keyboard.press("Enter");
		expect(await clear.isDisabled()).toBe(true);
		expect(await box.evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape then immediate tab leaves the closing filters popover", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.getByRole("button", { name: /^Filters/ }).click();
		await page.getByRole("button", { name: "Unread only" }).focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await page.waitForTimeout(200);
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard choices switch Group by modes and preserve keyboard focus", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const trigger = page.getByRole("button", { name: "Group by", exact: true });
		await trigger.focus();
		await page.keyboard.press("Enter");
		const byFeed = page.getByRole("menuitem", { name: "By feed", exact: true });
		await byFeed.focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-ib-section").first().waitFor();
		await trigger.focus();
		await page.keyboard.press("Space");
		await page.getByRole("menuitem", { name: "No groups", exact: true }).focus();
		await page.keyboard.press("Enter");
		await until(() => page.locator(".gx-ib-section").count(), 0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("held Space release after closing Group by does not reopen its menu", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		const trigger = page.getByRole("button", { name: "Group by", exact: true });
		await trigger.focus();
		await page.keyboard.down("Space");
		const choice = page.getByRole("menuitem", { name: "By feed", exact: true });
		await choice.waitFor();
		await choice.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		await choice.waitFor({ state: "detached" });
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		await trigger.focus();
		await page.keyboard.down("Space");
		await choice.waitFor();
		await choice.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		await choice.waitFor({ state: "detached" });
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape then immediate tab leaves the closing group menu", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.getByRole("button", { name: "Group by", exact: true }).click();
		await page.getByRole("menuitem", { name: "No groups", exact: true }).focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await page.waitForTimeout(200);
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await page.getByRole("button", { name: "Group by", exact: true }).click();
		await page.getByRole("menuitem", { name: "By feed", exact: true }).click();
		await page.locator(".gx-ib-section").first().waitFor();
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape then immediate enter does not activate a closing group choice", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.getByRole("button", { name: "Group by", exact: true }).click();
		await page.getByRole("menuitem", { name: "By feed", exact: true }).focus();
		await pressPaused(page, "Escape", "Enter");
		await page.getByRole("menuitem", { name: "No groups", exact: true }).waitFor();
		expect(await page.locator(".gx-ib-section").count()).toBe(0);
		await page.clock.resume();
		await page.getByRole("menuitem", { name: "No groups", exact: true }).waitFor({ state: "detached" });
		expect(await page.locator(".gx-ib-section").count()).toBe(0);
		await page.getByRole("button", { name: "Group by", exact: true }).click();
		await page.getByRole("menuitem", { name: "By feed", exact: true }).click();
		await page.locator(".gx-ib-section").first().waitFor();
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape then immediate tab leaves the closing list actions menu", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh" }).focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await page.waitForTimeout(200);
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape then immediate enter does not activate a closing list action", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.locator(".gx-ib-open").first().click();
		await until(() => page.locator(".gx-ib-item.gx-active.gx-ib-new").count(), 0);
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Mark all as unread", exact: true }).focus();
		await pressPaused(page, "Escape", "Enter");
		await page.clock.resume();
		await page.waitForTimeout(400);
		await page.getByRole("menuitem", { name: "Mark all as unread", exact: true }).waitFor({ state: "detached" });
		expect(await page.locator(".gx-ib-item.gx-active.gx-ib-new").count()).toBe(0);
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Mark all as unread", exact: true }).click();
		await until(() => page.locator(".gx-ib-item.gx-active.gx-ib-new").count(), 1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("enter activates focused controls without navigating away from inbox", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.keyboard.press("ArrowDown");
		await until(() => page.locator(".gx-ib-item.gx-active").count(), 1);
		const settings = page.getByRole("button", { name: "Inbox settings" });
		await settings.focus();
		await page.keyboard.press("Enter");
		const item = page.getByRole("menuitem", { name: "Hide read messages" });
		await item.waitFor();
		await item.focus();
		expect(new URL(page.url()).pathname).toBe("/workspace/inboxApp");
		await page.keyboard.press("Escape");
		await item.waitFor({ state: "detached" });
		await until(() => page.locator(".gx-ib-item.gx-active").count(), 1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("foundry notifications and gotham inbox maintain independent stores and unread counts", async () => {
	const channel = await asAuthor("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "foundry-isolation-watch", kind: "channel" }) }).then((r) => r.json());
	await asAuthor(`/gotham/api/v1/channels/${channel.id}`, { method: "PUT", body: JSON.stringify({ members: [authorId, meId] }) });
	await asAuthor("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel: channel.id, text: "@root gotham only mention", mentions: [{ type: "user", pk: meId, title: "root" }] }) });
	const unreadShares = async () => {
		const { values } = await (await call("/notifications/api/notifications?notificationTypes=compass:share")).json() as { values: { id: string; acknowledged: boolean }[] };
		return values.filter((item) => !item.acknowledged).map((item) => item.id);
	};
	const foundryBefore = await unreadShares();
	const created = await (await call("/notifications/api/notifications", { method: "POST", body: JSON.stringify({ type: "compass:share", arguments: { title: "Foundry only toast" } }) })).json() as { id: string };
	expect(Boolean(created.id)).toBe(true);
	const expectedUnread = [created.id, ...foundryBefore];
	expect(await unreadShares()).toEqual(expectedUnread);
	const browser = await chromium.launch({ args: ["--enable-features=NetworkServiceInProcess"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		expect(await page.locator(".gx-ib-item", { hasText: "Foundry only toast" }).count()).toBe(0);
		await page.locator(".gx-ib-feed", { hasText: "foundry-isolation-watch" }).click();
		await page.locator(".gx-ib-open").first().click();
		await page.keyboard.press("e");
		await page.getByText("No message selected").waitFor();
		expect(await unreadShares()).toEqual(expectedUnread);
		const markFoundry = await call("/notifications/api/notifications/mark-read", { method: "POST", body: JSON.stringify({ ids: [created.id] }) });
		expect(markFoundry.ok).toBe(true);
		expect(await unreadShares()).toEqual(foundryBefore);
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByText("Show starred and archived").click();
		await page.locator(".gx-ib-view-name", { hasText: /^Archived$/ }).click();
		expect(await page.locator(".gx-ib-item", { hasText: "foundry-isolation-watch" }).count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("geofence crossing alert exposes Open in Gaia and opens the crossing object", async () => {
	const createAirport = await call("/api/v2/ontologies/fossantir/actions/create-airports/apply", { method: "POST", body: JSON.stringify({ parameters: { code: "FENCE1", city: "Outside", lat: 10, lon: 10 } }) });
	expect(createAirport.ok).toBe(true);
	const sub = await call("/gotham/api/v1/subscriptions", {
		method: "POST",
		body: JSON.stringify({ alertType: "geofence", title: "Track entered geofence", objectType: "airports", polygon: [[-1, -1], [1, -1], [1, 1], [-1, 1]], transition: "both" }),
	});
	expect(sub.ok).toBe(true);
	const enterFence = await call("/api/v2/ontologies/fossantir/actions/modify-airports/apply", { method: "POST", body: JSON.stringify({ parameters: { objectRid: "FENCE1", lat: 0, lon: 0 } }) });
	expect(enterFence.ok).toBe(true);
	await until(async () => {
		const { data } = await (await call("/gotham/api/v1/inboxmessages")).json();
		return data.some((item: { feed: string; transition: string }) => item.feed === "Track entered geofence" && item.transition === "enter");
	}, true);
	const browser = await chromium.launch({ args: ["--enable-features=NetworkServiceInProcess"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await openInbox(page);
		await page.evaluate(() => {
			(window as unknown as { __inboxShell?: string }).__inboxShell = "intact";
		});
		await page.locator(".gx-ib-feed", { hasText: "Track entered geofence" }).click();
		await page.locator(".gx-ib-open").first().click();
		const openGaia = page.getByRole("button", { name: "Open in Gaia", exact: true });
		await openGaia.waitFor();
		await openGaia.click();
		await page.waitForURL(/\/workspace\/gaiaHomeApp\?object=airports%2FFENCE1/);
		expect(await page.evaluate(() => (window as unknown as { __inboxShell?: string }).__inboxShell)).toBe("intact");
	} finally {
		await browser.close();
	}
}, 240_000);
