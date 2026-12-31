import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

const origin = "http://localhost:8934";

type Fixture = { cards: { id: string; title: string; assignee: string; stage: string; created: string }[]; hold?: Promise<void>; delayedBoardReads?: { count: number; hold: Promise<void>; started: () => void; status?: number }; failList?: { kind: string; active: boolean }; failMe?: { remaining: number }; failState?: { remaining: number }; states?: { id: string; key: string; read?: boolean; starred?: boolean; archived?: boolean }[]; failWrites?: boolean; failWriteKey?: string; failPrefs?: boolean; failPrefsCount?: { remaining: number }; failPrefsAfterWrite?: { remaining: number }; failPrefsGet?: { remaining: number }; prefs?: { muted: string[]; feedChannels?: Record<string, string> }; prefsGetHold?: Promise<void>; prefsGetHoldCount?: number; prefsGetStarted?: () => void; prefsHold?: Promise<void>; writeHold?: Promise<void>; writeStarted?: () => void; prefsPutCount?: { value: number }; failFirstWrite?: { hold: Promise<void>; started: () => void; failed: boolean } };

const inbox = async (fixture: Fixture, visit: (page: Page, writes: Record<string, unknown>[]) => Promise<void>) => {
	const previous = process.env.FOSSANTIR_PRODUCT;
	process.env.FOSSANTIR_PRODUCT = "gotham";
	const { default: gotham, gothamWorkspacePage } = await import("../services/gotham").finally(() => {
		if (previous === undefined) delete process.env.FOSSANTIR_PRODUCT;
		else process.env.FOSSANTIR_PRODUCT = previous;
	});
	const { product, setProduct } = await import("../lib/product-flavor");
	const priorProduct = product();
	if (priorProduct !== "gotham") await setProduct("gotham");
	const writes: Record<string, unknown>[] = [];
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 }, deviceScaleFactor: 1 });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			const path = url.pathname;
			if (path === "/workspace/inboxApp") {
				const shell = gothamWorkspacePage(path);
				if (!shell) throw new Error("Inbox shell unavailable");
				return route.fulfill({ contentType: "text/html", body: await shell.text() });
			}
			if (path.startsWith("/gotham/assets/")) {
				const response = await gotham.handle({ req: new Request(url), method: "GET", path, url, body: async () => undefined });
				if (!response) return route.abort();
				return route.fulfill({ contentType: response.headers.get("content-type") ?? undefined, body: await response.text() });
			}
			if (path === "/gotham/api/users/me" && fixture.failMe && fixture.failMe.remaining > 0) {
				fixture.failMe.remaining -= 1;
				return route.fulfill({ status: 500, json: { errorName: "Down" } });
			}
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", username: "reader", displayName: "Reader" } });
			if (path === "/gotham/api/settings") return route.fulfill({ json: {} });
			if (path === "/gotham/api/users/me/prefs") {
				if (route.request().method() === "GET") {
					const snapshot = structuredClone(fixture.prefs ?? { muted: [], stars: [], favorites: [], seen: {} });
					if (fixture.prefsGetHoldCount && fixture.prefsGetHoldCount > 0) {
						fixture.prefsGetHoldCount -= 1;
						fixture.prefsGetStarted?.();
						await fixture.prefsGetHold;
					}
					if (fixture.failPrefsGet && fixture.failPrefsGet.remaining > 0) {
						fixture.failPrefsGet.remaining -= 1;
						return route.fulfill({ status: 503, json: { errorName: "Down" } });
					}
					return route.fulfill({ json: snapshot });
				}
				if (fixture.prefsPutCount) fixture.prefsPutCount.value += 1;
				await fixture.prefsHold;
				if (fixture.failPrefs || (fixture.failPrefsCount && fixture.failPrefsCount.remaining > 0)) {
					if (fixture.failPrefsCount) fixture.failPrefsCount.remaining -= 1;
					return route.fulfill({ status: 500, json: { errorName: "Down" } });
				}
				fixture.prefs = { ...(fixture.prefs ?? { muted: [] }), ...route.request().postDataJSON() };
				if (fixture.failPrefsAfterWrite && fixture.failPrefsAfterWrite.remaining > 0) {
					fixture.failPrefsAfterWrite.remaining -= 1;
					return route.fulfill({ status: 500, json: { errorName: "Down" } });
				}
				return route.fulfill({ json: fixture.prefs });
			}
			if (path === `/gotham/api/v1/${fixture.failList?.kind}` && fixture.failList?.active && route.request().method() === "GET") return route.fulfill({ status: 503, json: { errorName: "Down" } });
			if (path === "/gotham/api/v1/boards") {
				if (fixture.delayedBoardReads && fixture.delayedBoardReads.count > 0) {
					fixture.delayedBoardReads.count -= 1;
					fixture.delayedBoardReads.started();
					await fixture.delayedBoardReads.hold;
					if (fixture.delayedBoardReads.status) return route.fulfill({ status: fixture.delayedBoardReads.status, json: { errorName: "Down" } });
				}
				await fixture.hold;
				return route.fulfill({ json: { data: [{ id: "board", name: "Facilities", cards: fixture.cards }] } });
			}
			if (path === "/gotham/api/v1/notifications" && route.request().method() === "GET") {
				if (fixture.failState && fixture.failState.remaining > 0) {
					fixture.failState.remaining -= 1;
					return route.fulfill({ status: 500, json: { errorName: "Down" } });
				}
				return route.fulfill({ json: { data: fixture.states ?? [] } });
			}
			if (path.startsWith("/gotham/api/v1/notifications") && route.request().method() !== "GET") {
				const body = route.request().postDataJSON();
				fixture.writeStarted?.();
				await fixture.writeHold;
				if (fixture.failFirstWrite && !fixture.failFirstWrite.failed) {
					fixture.failFirstWrite.failed = true;
					fixture.failFirstWrite.started();
					await fixture.failFirstWrite.hold;
					return route.fulfill({ status: 500, json: { errorName: "Down" } });
				}
				if (fixture.failWrites || body.key === fixture.failWriteKey) return route.fulfill({ status: 500, json: { errorName: "Down" } });
				writes.push(body);
				return route.fulfill({ json: { id: `state-${writes.length}`, ...body } });
			}
			if (path.startsWith("/gotham/api/")) return route.fulfill({ json: { data: [] } });
			return route.abort();
		});
		await page.goto(`${origin}/workspace/inboxApp`);
		await visit(page, writes);
	} finally {
		await browser.close();
		if (priorProduct !== "gotham") await setProduct(priorProduct);
	}
};

const cards = [
	{ id: "a", title: "Review inspection notes", assignee: "reader", stage: "todo", created: "2023-06-15T19:59:00Z" },
	{ id: "b", title: "Check berth schedule", assignee: "reader", stage: "todo", created: "2023-06-14T10:00:00Z" },
];

const background = (page: Page, selector: string) => page.locator(selector).first().evaluate((e) => getComputedStyle(e).backgroundColor);

test("shows a loading status until messages arrive", async () => {
	let release = () => {};
	const hold = new Promise<void>((resolve) => {
		release = resolve;
	});
	await inbox({ cards, hold }, async (page) => {
		await page.getByRole("status", { name: "Loading messages" }).waitFor();
		release();
		await page.getByRole("button", { name: /Review inspection notes/ }).waitFor();
		expect(await page.getByRole("status", { name: "Loading messages" }).count()).toBe(0);
	});
});

test("draws unread, selected and focused rows like the reference", async () => {
	await inbox({ cards }, async (page, writes) => {
		const first = page.locator(".gx-ib-item").first();
		await first.waitFor();
		expect(await page.locator(".gx-ib-item.gx-ib-new").count()).toBe(2);
		const marker = first.locator(".gx-ib-dot");
		expect(await marker.evaluate((element) => {
			const bounds = element.getBoundingClientRect();
			const row = element.closest(".gx-ib-item");
			if (!row) throw new Error("Unread marker has no message row");
			const origin = row.getBoundingClientRect();
			return [bounds.x - origin.x, bounds.y - origin.y, bounds.width, bounds.height];
		})).toEqual([9, 30, 6, 6]);
		expect(await page.locator(".gx-ib-dot.gx-ib-unread").first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(99, 145, 255)");
		expect(await first.locator(".gx-ib-subject").evaluate((e) => getComputedStyle(e).fontWeight)).toBe("600");
		await page.getByRole("button", { name: /Review inspection notes/ }).click();
		await page.getByRole("heading", { name: "Review inspection notes" }).waitFor();
		expect(await background(page, ".gx-ib-item.gx-active")).toBe("rgb(26, 66, 125)");
		expect(await page.locator(".gx-ib-item.gx-active .gx-ib-date").evaluate((e) => getComputedStyle(e).color)).toBe("rgb(121, 151, 201)");
		expect(await page.locator('.gx-ib-open[aria-current="true"]').count()).toBe(1);
		expect(await page.locator(".gx-ib-item.gx-ib-new").count()).toBe(1);
		expect(writes.at(-1)).toMatchObject({ key: "card:board:a", read: true });
		await page.locator(".gx-ib-item.gx-active").hover();
		expect(await background(page, ".gx-ib-item.gx-active")).toBe("rgb(26, 66, 125)");
		await page.locator(".gx-ib-open").nth(1).focus();
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Tab");
		expect(await page.locator(".gx-ib-open").nth(1).evaluate((e) => getComputedStyle(e).outlineStyle)).toBe("solid");
	});
});

test("marks the active sidebar view and keeps it on hover", async () => {
	await inbox({ cards }, async (page) => {
		await page.locator(".gx-ib-item").first().waitFor();
		const view = page.locator(".gx-ib-view.gx-active");
		expect(await view.innerText()).toContain("All messages");
		const current = page.locator('.gx-ib-side [aria-current="true"]');
		expect(await current.allInnerTexts()).toEqual([await view.innerText()]);
		expect(await view.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(67, 75, 86)");
		await view.hover();
		expect(await view.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(67, 75, 86)");
		await page.getByRole("button", { name: "Requests" }).click();
		expect(await current.count()).toBe(1);
		expect(await current.innerText()).toContain("Requests");
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click();
		expect(await current.count()).toBe(1);
		expect(await current.innerText()).toContain("Workbench");
		expect(await page.locator('.gx-ib-view[aria-current="true"]').count()).toBe(0);
	});
});

test("disables actions that would do nothing and explains empty views", async () => {
	await inbox({ cards }, async (page) => {
		await page.getByRole("button", { name: /Review inspection notes/ }).click();
		await page.getByRole("heading", { name: "Review inspection notes" }).waitFor();
		await page.getByRole("button", { name: "List actions" }).click();
		const unreadAll = page.getByRole("menuitem", { name: "Mark all as unread" });
		const readAll = page.getByRole("menuitem", { name: "Mark all as read" });
		expect(await readAll.getAttribute("aria-disabled")).not.toBe("true");
		await readAll.click();
		await page.locator(".gx-ib-item.gx-ib-new").waitFor({ state: "detached" });
		await page.getByRole("button", { name: "List actions" }).click();
		expect(await page.getByRole("menuitem", { name: "Mark all as read" }).getAttribute("aria-disabled")).toBe("true");
		expect(await unreadAll.getAttribute("aria-disabled")).not.toBe("true");
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Mark all as read" }).waitFor({ state: "detached" });
		const unread = page.getByRole("button", { name: "Mark as unread" });
		await unread.hover();
		await page.locator(".bp6-tooltip").getByText("Mark as unread").waitFor();
		await unread.focus();
		await unread.press("Enter");
		expect(await unread.getAttribute("aria-disabled")).toBe("true");
		expect(await unread.evaluate((element) => element === document.activeElement)).toBe(true);
		await unread.press("Enter");
		expect(await unread.getAttribute("aria-disabled")).toBe("true");
		await page.getByRole("button", { name: /^Filters/ }).click();
		for (const name of ["Unread only", "Clear filters"]) {
			const button = page.getByRole("button", { name });
			const [boxLeft, labelLeft] = await Promise.all([button.evaluate((e) => e.getBoundingClientRect().left), button.locator(".bp6-icon").first().evaluate((e) => e.getBoundingClientRect().left)]);
			expect(labelLeft - boxLeft).toBeLessThan(12);
		}
		const unreadOnlyButton = page.getByRole("button", { name: "Unread only" });
		expect(await unreadOnlyButton.getAttribute("aria-pressed")).toBe("false");
		await unreadOnlyButton.click();
		expect(await unreadOnlyButton.getAttribute("aria-pressed")).toBe("true");
		expect(await page.locator(".gx-ib-item").count()).toBe(1);
		await page.getByLabel("Filter messages").fill("zzzz");
		await page.getByRole("heading", { name: "No matching messages" }).waitFor();
		expect(await page.getByText('Nothing in All messages matches "zzzz".').count()).toBe(1);
		await page.getByRole("button", { name: "Clear filters" }).click();
		expect(await unreadOnlyButton.getAttribute("aria-pressed")).toBe("false");
		expect(await page.locator(".gx-ib-item").count()).toBe(2);
		expect(await page.getByRole("button", { name: "Clear filters" }).isDisabled()).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByRole("menuitem", { name: "Show starred and archived" }).click();
		await page.getByRole("button", { name: "Starred" }).click();
		await page.getByRole("heading", { name: "No starred messages" }).waitFor();
	});
});

test("explains an empty unread search without claiming read matches do not exist", async () => {
	await inbox({ cards, states: cards.map((card) => ({ id: `state-${card.id}`, key: `card:board:${card.id}`, read: true })) }, async (page) => {
		await page.getByRole("button", { name: /^Filters/ }).click();
		await page.getByLabel("Filter messages").fill("Review inspection notes");
		expect(await page.locator(".gx-ib-item").count()).toBe(1);
		await page.getByRole("button", { name: "Unread only" }).click();
		await page.getByRole("heading", { name: "No unread matching messages", exact: true }).waitFor({ timeout: 3000 });
		expect(await page.getByText('No unread messages in All messages match "Review inspection notes".', { exact: true }).count()).toBe(1);
		await page.getByRole("button", { name: "Unread only" }).click();
		expect(await page.locator(".gx-ib-item").count()).toBe(1);
	});
});

test.each(["List actions", "Filters (0)"])("leaves closing %s controls out of the tab order", async (name) => {
	await inbox({ cards }, async (page) => {
		const trigger = page.getByRole("button", { name, exact: true });
		const control = name === "List actions" ? page.getByRole("menuitem", { name: "Mark all as read" }) : page.getByLabel("Filter messages");
		for (const key of ["Tab", "Shift+Tab"]) {
			await trigger.click();
			await control.focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press(key);
			expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
			expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
			await control.waitFor({ state: "detached" });
			expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
		}
		await trigger.click();
		await control.focus();
		expect(await control.evaluate((element) => document.activeElement === element)).toBe(true);
	});
});

test.each(["Inbox settings", "List actions", "Filters (0)", "Group by"])("releasing held Space after Escape does not reopen %s", async (name) => {
	await inbox({ cards }, async (page) => {
		const trigger = page.getByRole("button", { name, exact: true });
		const control = name === "Filters (0)" ? page.getByRole("button", { name: "Unread only" }) : page.getByRole("menuitem").first();
		await trigger.click();
		await control.focus();
		await page.keyboard.down("Space");
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		await control.waitFor({ state: "detached", timeout: 3000 });
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		await trigger.press("Space");
		await control.waitFor();
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		await page.keyboard.press("Escape");
		await control.waitFor({ state: "detached" });
		await trigger.focus();
		await page.keyboard.down("Space");
		await control.waitFor();
		await page.waitForFunction(() => Boolean(document.activeElement?.closest(".bp6-overlay")));
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		await control.waitFor({ state: "detached", timeout: 3000 });
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
	});
});

test.each(["Inbox settings", "List actions", "Filters (0)", "Group by"])("closes %s when Tab leaves its final enabled control", async (name) => {
	await inbox({ cards }, async (page) => {
		const trigger = page.getByRole("button", { name, exact: true });
		await trigger.click();
		const last = name === "Filters (0)" ? page.getByRole("button", { name: "Unread only" }) : page.getByRole("menuitem", { name: name === "List actions" ? "Refresh" : name === "Group by" ? "By feed" : "Show starred and archived", exact: true });
		await last.focus();
		await page.keyboard.press("Tab");
		await last.waitFor({ state: "detached", timeout: 3000 });
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		expect(await page.evaluate(() => document.activeElement !== document.body && !document.activeElement?.closest(".bp6-popover-content"))).toBe(true);
		await trigger.focus();
		await trigger.press("Enter");
		const first = name === "Filters (0)" ? page.getByLabel("Filter messages") : page.getByRole("menuitem").filter({ hasText: name === "List actions" ? "Mark all as read" : name === "Group by" ? "No groups" : "Hide read messages" });
		await first.waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem" || document.activeElement?.getAttribute("aria-label") === "Filter messages", undefined, { timeout: 1500 });
		await page.keyboard.press("Shift+Tab");
		await first.waitFor({ state: "detached", timeout: 3000 });
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		expect(await page.evaluate(() => document.activeElement !== document.body && !document.activeElement?.closest(".bp6-popover-content"))).toBe(true);
	});
});

test("keeps filter text and selection during composing navigation", async () => {
	await inbox({ cards }, async (page) => {
		await page.getByRole("button", { name: /Review inspection notes/ }).click();
		await page.getByRole("heading", { name: "Review inspection notes", exact: true }).waitFor();
		await page.getByRole("button", { name: /^Filters/ }).click();
		const input = page.getByLabel("Filter messages");
		await input.fill("inspection");
		await input.dispatchEvent("keydown", { key: "Tab", isComposing: true, bubbles: true });
		expect(await input.inputValue()).toBe("inspection");
		expect(await input.isVisible()).toBe(true);
	});
});

test("closes open header popovers and the new channel dialog on history navigation", async () => {
	await inbox({ cards }, async (page) => {
		const settings = page.getByRole("button", { name: "Inbox settings", exact: true });
		await settings.click();
		const hideRead = page.getByRole("menuitem", { name: "Hide read messages" });
		await hideRead.waitFor();
		await page.evaluate(() => dispatchEvent(new PopStateEvent("popstate")));
		await hideRead.waitFor({ state: "detached", timeout: 3000 });
		expect(await settings.getAttribute("aria-expanded")).toBe("false");
		const group = page.getByRole("button", { name: "Group by", exact: true });
		await group.click();
		const noGroups = page.getByRole("menuitem", { name: "No groups", exact: true });
		await noGroups.waitFor();
		await page.evaluate(() => dispatchEvent(new PopStateEvent("popstate")));
		await noGroups.waitFor({ state: "detached", timeout: 3000 });
		expect(await group.getAttribute("aria-expanded")).toBe("false");
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to channel" }).hover();
		await page.getByRole("menuitem", { name: "New channel..." }).click();
		const dialog = page.getByRole("dialog", { name: "New channel" });
		await dialog.waitFor();
		await page.evaluate(() => dispatchEvent(new PopStateEvent("popstate")));
		await dialog.waitFor({ state: "hidden", timeout: 3000 });
	});
});

test("distinguishes an empty inbox from an empty archive", async () => {
	await inbox({ cards: [] }, async (page) => {
		await page.getByRole("heading", { name: "No messages", exact: true }).waitFor();
		const settings = page.getByRole("button", { name: "Inbox settings" });
		await settings.click();
		await page.getByRole("menuitem", { name: "Show starred and archived" }).click();
		await page.getByRole("button", { name: "Archived", exact: true }).click();
		await page.getByRole("heading", { name: "No archived messages" }).waitFor();
		expect(await page.getByRole("heading", { name: "No messages", exact: true }).count()).toBe(0);
	});
});

test("offers a retry when the first load fails", async () => {
	const failMe = { remaining: 1 };
	await inbox({ cards, failMe }, async (page) => {
		await page.getByRole("alert").filter({ hasText: "Inbox failed to load" }).waitFor({ timeout: 3000 });
		const retry = page.getByRole("button", { name: "Try again" });
		await retry.focus();
		await retry.press("Enter");
		await page.getByRole("button", { name: /Review inspection notes/ }).waitFor();
		expect(await page.getByLabel("Search for feeds").evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.getByText("Inbox failed to load").count()).toBe(0);
	});
});

test("keeps retry focused after a repeated first-load failure", async () => {
	const failMe = { remaining: 2 };
	await inbox({ cards, failMe }, async (page) => {
		const retry = page.getByRole("button", { name: "Try again" });
		await retry.waitFor();
		await retry.focus();
		await retry.press("Enter");
		await page.getByText("Inbox failed to load").waitFor();
		expect(await retry.evaluate((element) => element === document.activeElement)).toBe(true);
		await retry.press("Enter");
		await page.getByRole("button", { name: /Review inspection notes/ }).waitFor();
		expect(await page.getByLabel("Search for feeds").evaluate((element) => element === document.activeElement)).toBe(true);
	});
});

test("initial retry recovery preserves focus moved to another control while loading", async () => {
	let release = () => {};
	const hold = new Promise<void>((resolve) => { release = resolve; });
	const fixture: Fixture = { cards, failMe: { remaining: 1 } };
	try {
		await inbox(fixture, async (page) => {
			const retry = page.getByRole("button", { name: "Try again" });
			await retry.waitFor();
			fixture.hold = hold;
			await retry.focus();
			await retry.press("Enter");
			await page.getByRole("status", { name: "Loading messages" }).waitFor();
			const search = page.getByRole("textbox", { name: "Search", exact: true });
			await search.focus();
			release();
			await page.getByRole("button", { name: /Review inspection notes/ }).waitFor();
			expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
		});
	} finally {
		release();
	}
});

test("keeps messages and keyboard focus through repeated refresh failures", async () => {
	const failState = { remaining: 0 };
	const fixture: Fixture = { cards, failState };
	let release = () => {};
	const hold = new Promise<void>((resolve) => { release = resolve; });
	try {
		await inbox(fixture, async (page) => {
			await page.getByRole("button", { name: /Review inspection notes/ }).waitFor();
			failState.remaining = 2;
			const actions = page.getByRole("button", { name: "List actions" });
			await actions.click();
			await page.getByRole("menuitem", { name: "Refresh" }).click();
			const notice = page.getByRole("alert").filter({ hasText: "Could not refresh messages" });
			await notice.waitFor();
			expect(await page.locator(".gx-ib-item").count()).toBe(2);
			const retry = page.getByRole("button", { name: "Try again" });
			const failure = page.waitForResponse((response) => response.url().endsWith("/gotham/api/v1/notifications") && response.status() === 500);
			await retry.press("Enter");
			await (await failure).finished();
			await notice.waitFor();
			expect(await actions.evaluate((element) => element === document.activeElement)).toBe(true);
			fixture.hold = hold;
			fixture.cards = [{ ...cards[0], title: "Updated inspection notes" }, cards[1]];
			await retry.press("Enter");
			await notice.waitFor({ state: "detached" });
			const search = page.getByLabel("Search for feeds");
			await search.focus();
			release();
			await page.getByRole("button", { name: /Updated inspection notes/ }).waitFor();
			expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
			expect(await page.locator(".gx-ib-item").count()).toBe(2);
		});
	} finally {
		release();
	}
});

test("reports failed feed loads instead of showing a false empty inbox", async () => {
	const failList = { kind: "boards", active: true };
	await inbox({ cards, failList }, async (page) => {
		await page.getByText("Inbox failed to load").waitFor({ timeout: 3000 });
		expect(await page.getByRole("heading", { name: "No messages", exact: true }).count()).toBe(0);
		failList.active = false;
		await page.getByRole("button", { name: "Try again" }).click();
		await page.getByRole("button", { name: /Review inspection notes/ }).waitFor();
		failList.active = true;
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh" }).click();
		await page.getByText("Could not refresh messages").waitFor({ timeout: 3000 });
		expect(await page.locator(".gx-ib-item").count()).toBe(2);
		failList.active = false;
		await page.getByRole("button", { name: "Try again" }).click();
		await page.getByText("Could not refresh messages").waitFor({ state: "detached" });
		expect(await page.locator(".gx-ib-item").count()).toBe(2);
	});
});

test("ignores an older failed refresh after a newer refresh succeeds", async () => {
	let release = () => {};
	let started = () => {};
	const hold = new Promise<void>((resolve) => { release = resolve; });
	const firstStarted = new Promise<void>((resolve) => { started = resolve; });
	const delayedBoardReads = { count: 0, hold, started, status: 503 };
	await inbox({ cards, delayedBoardReads }, async (page) => {
		await page.getByRole("button", { name: /Review inspection notes/ }).waitFor();
		delayedBoardReads.count = 1;
		const failedResponse = page.waitForResponse((response) => response.url().endsWith("/gotham/api/v1/boards") && response.status() === 503);
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh" }).click();
		await firstStarted;
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh" }).click();
		await page.waitForTimeout(150);
		release();
		await (await failedResponse).finished();
		await page.waitForTimeout(150);
		expect(await page.getByText("Could not refresh messages").count()).toBe(0);
		expect(await page.locator(".gx-ib-item").count()).toBe(2);
	});
});

test("keeps pending triage visible when refreshing before a successful save", async () => {
	let release = () => {};
	let started = () => {};
	const writeHold = new Promise<void>((resolve) => { release = resolve; });
	const firstStarted = new Promise<void>((resolve) => { started = resolve; });
	await inbox({ cards, writeHold, writeStarted: started }, async (page, writes) => {
		await page.getByRole("button", { name: /Review inspection notes/ }).click();
		await firstStarted;
		const loaded = page.waitForResponse((response) => response.url().endsWith("/gotham/api/v1/boards") && response.ok());
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh" }).click();
		await (await loaded).finished();
		await page.waitForTimeout(150);
		expect(await page.locator(".gx-ib-item.gx-active.gx-ib-new").count()).toBe(0);
		release();
		await page.waitForTimeout(150);
		expect(writes.at(-1)).toMatchObject({ key: "card:board:a", read: true });
		expect(await page.locator(".gx-ib-item.gx-active.gx-ib-new").count()).toBe(0);
	});
});

test("keeps a completed triage write when an older refresh finishes", async () => {
	let release = () => {};
	let started = () => {};
	const hold = new Promise<void>((resolve) => { release = resolve; });
	const firstStarted = new Promise<void>((resolve) => { started = resolve; });
	const delayedBoardReads = { count: 0, hold, started };
	await inbox({ cards, delayedBoardReads }, async (page, writes) => {
		await page.getByRole("button", { name: /Review inspection notes/ }).waitFor();
		delayedBoardReads.count = 1;
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh" }).click();
		await firstStarted;
		await page.getByRole("button", { name: /Review inspection notes/ }).click();
		await page.waitForFunction(() => !document.querySelector(".gx-ib-item.gx-active.gx-ib-new"));
		expect(writes.at(-1)).toMatchObject({ key: "card:board:a", read: true });
		release();
		await page.waitForTimeout(150);
		expect(await page.locator(".gx-ib-item.gx-active.gx-ib-new").count()).toBe(0);
	});
});

test("merges refreshed server triage fields untouched by a local edit", async () => {
	let release = () => {};
	let started = () => {};
	const hold = new Promise<void>((resolve) => { release = resolve; });
	const firstStarted = new Promise<void>((resolve) => { started = resolve; });
	const delayedBoardReads = { count: 0, hold, started };
	const fixture: Fixture = { cards, delayedBoardReads, states: [] };
	await inbox(fixture, async (page) => {
		await page.getByRole("button", { name: /Review inspection notes/ }).waitFor();
		fixture.states = [{ id: "remote-1", key: "card:board:a", read: false, starred: true, archived: false }];
		delayedBoardReads.count = 1;
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh" }).click();
		await firstStarted;
		await page.getByRole("button", { name: /Review inspection notes/ }).click();
		await page.waitForFunction(() => !document.querySelector(".gx-ib-item.gx-active.gx-ib-new"));
		release();
		await page.waitForFunction(() => !!document.querySelector(".gx-ib-item.gx-active .gx-ib-star"), undefined, { timeout: 3000 });
		expect(await page.locator(".gx-ib-item.gx-active.gx-ib-new").count()).toBe(0);
	});
});

test("puts a row back and says so when saving a change fails", async () => {
	await inbox({ cards, failWrites: true }, async (page) => {
		await page.locator(".gx-ib-item.gx-ib-new").first().waitFor();
		expect(await page.locator(".gx-ib-item.gx-ib-new").count()).toBe(2);
		await page.getByRole("button", { name: /Review inspection notes/ }).click();
		await page.getByRole("alert").filter({ hasText: "Could not save that change" }).waitFor();
		expect(await page.locator(".gx-ib-item.gx-ib-new").count()).toBe(2);
		const dismiss = page.getByRole("button", { name: "Dismiss" });
		await dismiss.focus();
		await dismiss.press("Enter");
		expect(await page.getByRole("button", { name: "List actions" }).evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.getByText("Could not save that change").count()).toBe(0);
	});
});

test("keeps successful changes when one bulk save fails", async () => {
	await inbox({ cards, failWriteKey: "card:board:b" }, async (page, writes) => {
		await page.locator(".gx-ib-item.gx-ib-new").first().waitFor();
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Mark all as read" }).click();
		await page.getByText("Could not save that change").waitFor();
		expect(writes).toMatchObject([{ key: "card:board:a", read: true }]);
		expect(await page.locator(".gx-ib-item.gx-ib-new").count()).toBe(1);
		expect(await page.locator(".gx-ib-item.gx-ib-new").innerText()).toContain("Check berth schedule");
	});
});

test("does not persist a failed read when a later star succeeds", async () => {
	let release = () => {};
	let started = () => {};
	const hold = new Promise<void>((resolve) => { release = resolve; });
	const firstStarted = new Promise<void>((resolve) => { started = resolve; });
	await inbox({ cards, failFirstWrite: { hold, started, failed: false } }, async (page, writes) => {
		await page.getByRole("button", { name: /Review inspection notes/ }).click();
		await firstStarted;
		await page.getByRole("button", { name: "Star", exact: true }).click();
		release();
		await page.getByText("Could not save that change").waitFor();
		await page.waitForFunction(() => !!document.querySelector(".gx-ib-item.gx-active .gx-ib-star"));
		await page.waitForTimeout(100);
		expect(writes).toMatchObject([{ key: "card:board:a", read: false, starred: true }]);
		expect(await page.locator(".gx-ib-item.gx-active.gx-ib-new").count()).toBe(1);
	});
});

test("keeps a feed unmuted when saving its preference fails", async () => {
	await inbox({ cards, failPrefs: true }, async (page) => {
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mute feed" }).click();
		await page.getByText("Could not save that change").waitFor();
		expect(await page.locator(".gx-ib-item").count()).toBe(2);
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mute feed" }).waitFor();
		expect(await page.getByRole("menuitem", { name: "Unmute feed" }).count()).toBe(0);
	});
});

test("preserves unrelated mutes when retrying after a preference save failure", async () => {
	const fixture: Fixture = { cards, failPrefsCount: { remaining: 1 }, prefs: { muted: ["chat:keep"] } };
	await inbox(fixture, async (page) => {
		const feed = page.locator(".gx-ib-feed", { hasText: "Workbench" });
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mute feed" }).click();
		await page.getByText("Could not save that change").waitFor();
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mute feed" }).click();
		await page.locator(".gx-ib-item").first().waitFor({ state: "detached" });
		expect(fixture.prefs?.muted).toEqual(["chat:keep", "inbox:Workbench"]);
	});
});

test("keeps mute intent when retrying a lost save response", async () => {
	const fixture: Fixture = { cards, failPrefsAfterWrite: { remaining: 1 }, prefs: { muted: ["chat:keep"] } };
	await inbox(fixture, async (page) => {
		const feed = page.locator(".gx-ib-feed", { hasText: "Workbench" });
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mute feed" }).click();
		await page.getByText("Could not save that change").waitFor();
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mute feed" }).click();
		await page.locator(".gx-ib-item").first().waitFor({ state: "detached" });
		expect(fixture.prefs?.muted).toEqual(["chat:keep", "inbox:Workbench"]);
	});
});

test("keeps the channel dialog open when saving fails", async () => {
	await inbox({ cards, failPrefs: true }, async (page) => {
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to channel" }).hover();
		await page.getByRole("menuitem", { name: "New channel..." }).click();
		await page.getByLabel("Channel name").fill("Operations");
		await page.getByRole("button", { name: "Create" }).click();
		const dialog = page.getByRole("dialog", { name: "New channel" });
		await dialog.getByRole("alert").filter({ hasText: "Could not save that change" }).waitFor();
		expect(await page.getByLabel("Channel name").inputValue()).toBe("Operations");
		expect(await dialog.getByRole("button", { name: "Create", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-ib-group-head", { hasText: "Operations" }).count()).toBe(0);
	});
});

test("reports failed preference reads instead of claiming every feed is unmuted", async () => {
	const failPrefsGet = { remaining: Number.POSITIVE_INFINITY };
	const fixture: Fixture = { cards, failPrefsGet, prefs: { muted: ["inbox:Workbench"], feedChannels: { Workbench: "Operations" } } };
	await inbox(fixture, async (page) => {
		await page.locator(".gx-ib-item").first().waitFor();
		await page.getByRole("alert").filter({ hasText: "Feed settings unavailable" }).waitFor();
		expect(await page.locator(".gx-ib-item").count()).toBe(2);
		failPrefsGet.remaining = 0;
		const retry = page.getByRole("button", { name: "Try again" });
		await retry.focus();
		await retry.press("Enter");
		expect(await page.getByRole("button", { name: "List actions" }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.getByText("Feed settings unavailable", { exact: true }).waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Operations", exact: true }).waitFor();
		expect(await page.locator(".gx-ib-item").count()).toBe(0);
	});
});

test("does not show a false unread badge when feed preferences are unavailable", async () => {
	const fixture: Fixture = { cards, failPrefsGet: { remaining: Number.POSITIVE_INFINITY }, prefs: { muted: ["inbox:Workbench"] } };
	await inbox(fixture, async (page) => {
		await page.locator(".gx-ib-item").first().waitFor();
		await page.getByText("Feed settings unavailable", { exact: true }).waitFor();
		expect(await page.locator(".gx-inbox-tag.gx-hot").count()).toBe(0);
		fixture.failPrefsGet = { remaining: 0 };
		fixture.prefs = { muted: [] };
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:inbox")));
		await page.getByRole("button", { name: "2 unread notifications", exact: true }).waitFor();
		fixture.failPrefsGet.remaining = Number.POSITIVE_INFINITY;
		fixture.prefs = { muted: ["inbox:Workbench"] };
		const failure = page.waitForResponse((response) => response.url().endsWith("/gotham/api/users/me/prefs") && response.status() === 503);
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:inbox")));
		await (await failure).finished();
		await page.waitForTimeout(100);
		expect(await page.getByRole("button", { name: "2 unread notifications", exact: true }).count()).toBe(1);
	});
});

test("an older delayed unread count does not replace the latest verified badge", async () => {
	let release = () => {};
	let started = () => {};
	const hold = new Promise<void>((resolve) => { release = resolve; });
	const firstStarted = new Promise<void>((resolve) => { started = resolve; });
	const fixture: Fixture = { cards, prefs: { muted: [] } };
	try {
		await inbox(fixture, async (page) => {
			await page.getByRole("button", { name: "2 unread notifications", exact: true }).waitFor();
			fixture.prefsGetHold = hold;
			fixture.prefsGetHoldCount = 1;
			fixture.prefsGetStarted = started;
			await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:inbox")));
			await firstStarted;
			fixture.prefs = { muted: ["inbox:Workbench"] };
			await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:inbox")));
			await page.getByRole("button", { name: "No unread notifications" }).waitFor();
			release();
			await page.waitForTimeout(150);
			expect(await page.getByRole("button", { name: "No unread notifications" }).count()).toBe(1);
		});
	} finally {
		release();
	}
});

test("refresh restores feed preferences after an initial read failure", async () => {
	const fixture: Fixture = { cards, failPrefsGet: { remaining: 1 }, prefs: { muted: ["inbox:Workbench"], feedChannels: { Workbench: "Operations" } } };
	await inbox(fixture, async (page) => {
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).waitFor();
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh" }).click();
		await page.getByRole("button", { name: "Operations", exact: true }).waitFor({ timeout: 3000 });
		expect(await page.locator(".gx-ib-item").count()).toBe(0);
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
		expect(await page.getByRole("menuitem", { name: "Unmute feed" }).count()).toBe(1);
	});
});

test("preserves existing feed channels when the initial preference read fails", async () => {
	const fixture: Fixture = { cards, failPrefsGet: { remaining: 1 }, prefs: { muted: ["inbox:Workbench"], feedChannels: { Other: "Existing" } } };
	await inbox(fixture, async (page) => {
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to channel" }).hover();
		await page.getByRole("menuitem", { name: "New channel..." }).click();
		await page.getByLabel("Channel name").fill("Operations");
		await page.getByRole("button", { name: "Create" }).click();
		await page.getByRole("dialog", { name: "New channel" }).waitFor({ state: "hidden" });
		expect(fixture.prefs?.feedChannels).toEqual({ Other: "Existing", Workbench: "Operations" });
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Unmute feed" }).waitFor();
		expect(await page.getByRole("menuitem", { name: "Unmute feed" }).count()).toBe(1);
	});
});

test("does not restore stale feed preferences after a pending save finishes", async () => {
	let releaseGet = () => {};
	let releasePut = () => {};
	let getStarted = () => {};
	const prefsGetHold = new Promise<void>((resolve) => { releaseGet = resolve; });
	const prefsHold = new Promise<void>((resolve) => { releasePut = resolve; });
	const started = new Promise<void>((resolve) => { getStarted = resolve; });
	const fixture: Fixture = { cards, prefsHold, prefs: { muted: [], feedChannels: {} } };
	await inbox(fixture, async (page) => {
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).waitFor();
		const put = page.waitForRequest((request) => request.url().endsWith("/gotham/api/users/me/prefs") && request.method() === "PUT");
		const saved = page.waitForResponse((response) => response.url().endsWith("/gotham/api/users/me/prefs") && response.request().method() === "PUT");
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mute feed" }).click();
		await put;
		fixture.prefsGetHold = prefsGetHold;
		fixture.prefsGetHoldCount = 1;
		fixture.prefsGetStarted = getStarted;
		await page.getByRole("button", { name: "List actions" }).click();
		await page.getByRole("menuitem", { name: "Refresh" }).click();
		await started;
		releasePut();
		await (await saved).finished();
		await page.waitForTimeout(150);
		expect(fixture.prefs?.muted).toContain("inbox:Workbench");
		releaseGet();
		await page.waitForTimeout(150);
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
		expect(await page.getByRole("menuitem", { name: "Unmute feed" }).count()).toBe(1);
	});
});

test("disables channel controls while saving feed preferences", async () => {
	let release = () => {};
	const hold = new Promise<void>((resolve) => { release = resolve; });
	const count = { value: 0 };
	await inbox({ cards, prefsHold: hold, prefsPutCount: count }, async (page) => {
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to channel" }).hover();
		await page.getByRole("menuitem", { name: "New channel..." }).click();
		await page.getByLabel("Channel name").fill("Operations");
		await page.getByRole("button", { name: "Create" }).click();
		const saving = page.getByRole("button", { name: "Saving channel" });
		await saving.waitFor();
		expect(await saving.getAttribute("aria-disabled")).toBe("true");
		expect(await saving.getAttribute("aria-busy")).toBe("true");
		expect(await page.getByLabel("Channel name").getAttribute("readonly")).not.toBeNull();
		await page.getByLabel("Channel name").press("x");
		expect(await page.getByLabel("Channel name").inputValue()).toBe("Operations");
		await saving.press("Enter");
		expect(count.value).toBe(1);
		expect(await page.getByRole("button", { name: "Cancel" }).isDisabled()).toBe(true);
		expect(await page.getByRole("dialog", { name: "New channel" }).locator(".bp6-dialog-close-button").count()).toBe(0);
		expect(count.value).toBe(1);
		await page.keyboard.press("Escape");
		expect(await page.getByRole("dialog", { name: "New channel" }).count()).toBe(1);
		release();
		await page.getByRole("dialog", { name: "New channel" }).waitFor({ state: "hidden" });
	});
});

test("returns focus to the feed when the channel dialog is cancelled", async () => {
	await inbox({ cards }, async (page) => {
		const feed = page.locator(".gx-ib-feed", { hasText: "Workbench" });
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to channel" }).hover();
		await page.getByRole("menuitem", { name: "New channel..." }).click();
		await page.getByRole("dialog", { name: "New channel" }).waitFor();
		await page.getByRole("button", { name: "Cancel" }).click();
		await page.getByRole("dialog", { name: "New channel" }).waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.classList.contains("gx-ib-feed"));
		expect(await feed.evaluate((e) => document.activeElement === e)).toBe(true);
	});
});

test("keeps the new channel dialog within a narrow viewport", async () => {
	await inbox({ cards }, async (page) => {
		await page.setViewportSize({ width: 320, height: 540 });
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to channel" }).hover();
		await page.getByRole("menuitem", { name: "New channel..." }).click();
		await page.getByRole("dialog", { name: "New channel" }).waitFor();
		await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
		const box = await page.getByRole("dialog", { name: "New channel" }).boundingBox();
		expect(box).not.toBeNull();
		expect(box?.x).toBeGreaterThanOrEqual(0);
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
	});
});

test("draws a keyboard focus ring on sidebar views, group heads and feeds", async () => {
	await inbox({ cards }, async (page) => {
		await page.locator(".gx-ib-item").first().waitFor();
		for (const selector of [".gx-ib-view", ".gx-ib-group-head", ".gx-ib-feed"]) {
			const target = page.locator(selector).first();
			await page.mouse.click(1100, 600);
			await page.keyboard.press("Tab");
			await target.focus();
			await page.keyboard.press("Shift+Tab");
			await page.keyboard.press("Tab");
			const ring = await target.evaluate((e) => [document.activeElement === e, getComputedStyle(e).outlineStyle, getComputedStyle(e).outlineColor, getComputedStyle(e).outlineWidth]);
			expect(ring).toEqual([true, "solid", "rgb(138, 187, 255)", "2px"]);
		}
	});
});

test("contains a long unmatched feed search", async () => {
	await inbox({ cards }, async (page) => {
		await page.locator(".gx-ib-feed").first().waitFor();
		const query = "unmatched".repeat(100);
		await page.getByLabel("Search for feeds").fill(query);
		const empty = page.locator(".gx-ib-feed-empty");
		await empty.waitFor();
		expect(await empty.innerText()).toContain(query);
		const sizes = await page.locator(".gx-ib-side-list").evaluate((e) => [e.scrollWidth, e.clientWidth]);
		expect(sizes[0]).toBeLessThanOrEqual(sizes[1]);
	});
});

test("collapses a feed group and says when a feed search matches nothing", async () => {
	await inbox({ cards }, async (page) => {
		await page.locator(".gx-ib-item").first().waitFor();
		const groups = page.locator(".gx-ib-group");
		const count = await groups.count();
		let index = -1;
		for (let i = 0; i < count; i++) {
			if (await groups.nth(i).locator(".gx-ib-feed").count()) {
				index = i;
				break;
			}
		}
		const head = groups.nth(index).locator(".gx-ib-group-head");
		expect(await head.getAttribute("aria-expanded")).toBe("true");
		const feeds = await page.locator(".gx-ib-feed").count();
		expect(feeds).toBeGreaterThan(0);
		await head.click();
		expect(await head.getAttribute("aria-expanded")).toBe("false");
		expect(await page.locator(".gx-ib-feed").count()).toBeLessThan(feeds);
		await head.click();
		expect(await page.locator(".gx-ib-feed").count()).toBe(feeds);
		expect(await page.locator(".gx-ib-feed-empty").count()).toBe(0);
		await page.getByLabel("Search for feeds").fill("zzzz");
		await page.getByText('No feeds match "zzzz".').waitFor();
		expect(await page.locator(".gx-ib-feed").count()).toBe(0);
		await page.getByLabel("Search for feeds").fill("");
		expect(await page.locator(".gx-ib-feed-empty").count()).toBe(0);
	});
});

test("swaps the detail toolbar labels for starred and archived messages", async () => {
	await inbox({ cards }, async (page, writes) => {
		await page.getByRole("button", { name: /Review inspection notes/ }).click();
		await page.getByRole("heading", { name: "Review inspection notes" }).waitFor();
		await page.getByRole("button", { name: "Star", exact: true }).click();
		await page.getByRole("button", { name: "Unstar" }).waitFor();
		expect(await page.locator(".gx-ib-item.gx-active .gx-ib-star").count()).toBe(1);
		await page.getByRole("button", { name: "Unstar" }).hover();
		await page.locator(".bp6-tooltip").getByText("Unstar").waitFor();
		await page.getByRole("button", { name: "Archive", exact: true }).click();
		await page.getByRole("heading", { name: "Check berth schedule" }).waitFor();
		expect(writes.some((write) => write.key === "card:board:a" && write.starred === true && write.archived === true)).toBe(true);
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByRole("menuitem", { name: "Show starred and archived" }).click();
		await page.getByRole("button", { name: "Archived" }).click();
		await page.getByRole("button", { name: /Review inspection notes/ }).click();
		await page.getByRole("button", { name: "Move to inbox" }).waitFor();
		expect(await page.getByRole("button", { name: "Unstar" }).count()).toBe(1);
		await page.getByRole("button", { name: "Move to inbox" }).click();
		expect(writes.at(-1)).toMatchObject({ key: "card:board:a", archived: false });
	});
});

test("colours the inbox watch tab strip like the reference history tab", async () => {
	await inbox({ cards }, async (page) => {
		await page.locator(".gx-ib-item").first().waitFor();
		await page.evaluate(() => {
			const section = document.createElement("section");
			section.className = "gx-ib-watch";
			section.innerHTML = `
				<div class="bp6-tabs" role="tablist">
					<div class="bp6-tab" role="tab" aria-selected="false" tabindex="-1">Properties</div>
					<div class="bp6-tab" role="tab" aria-selected="true" tabindex="0">History</div>
					<div class="bp6-tab-indicator-wrapper"><div class="bp6-tab-indicator"></div></div>
				</div>`;
			document.querySelector(".gx-ib-detail")?.appendChild(section);
		});
		const active = page.locator(".gx-ib-watch .bp6-tab[aria-selected='true']");
		const inactive = page.locator(".gx-ib-watch .bp6-tab[aria-selected='false']");
		expect(await active.evaluate((e) => getComputedStyle(e).color)).toBe("rgb(146, 185, 225)");
		expect(await inactive.evaluate((e) => getComputedStyle(e).color)).toBe("rgb(171, 179, 191)");
		expect(await page.locator(".gx-ib-watch .bp6-tab-indicator").evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).height])).toEqual(["rgb(146, 185, 225)", "2px"]);
		await inactive.hover();
		expect(await inactive.evaluate((e) => getComputedStyle(e).color)).toBe("rgb(211, 216, 222)");
	});
});

test("hiding starred and archived returns a hidden active view to all messages", async () => {
	await inbox({ cards, states: [{ id: "archived-a", key: "card:board:a", read: true, archived: true }] }, async (page) => {
		await page.getByRole("button", { name: /Check berth schedule/ }).waitFor();
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByRole("menuitem", { name: "Show starred and archived" }).click();
		await page.getByRole("button", { name: "Archived", exact: true }).click();
		await page.getByRole("button", { name: /Review inspection notes/ }).click();
		await page.getByRole("heading", { name: "Review inspection notes" }).waitFor();
		await page.getByRole("button", { name: "Inbox settings" }).click();
		await page.getByRole("menuitem", { name: "Hide starred and archived" }).click();
		expect(await page.locator(".gx-ib-view.gx-active").count()).toBe(1);
		expect(await page.locator(".gx-ib-view.gx-active").innerText()).toContain("All messages");
		expect(await page.locator(".gx-ib-list-head > span").first().innerText()).toBe("All messages");
		expect(await page.getByRole("button", { name: /Check berth schedule/ }).count()).toBe(1);
		expect(await page.getByRole("button", { name: /Review inspection notes/ }).count()).toBe(0);
		expect(await page.getByRole("heading", { name: "No message selected" }).count()).toBe(1);
	});
});
