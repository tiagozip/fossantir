import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("new channel preserves deliberate exit focus and cannot close while saving", async () => {
	const directory = await mkdtemp(join(tmpdir(), "inbox-dialog-state-"));
	const browser = await chromium.launch();
	let release = () => {};
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {Inbox} from ${JSON.stringify(resolve(root, "web/gotham/inbox.tsx"))}; createRoot(document.getElementById("root")).render(<Inbox/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("Inbox bundle missing");
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		const hold = new Promise<void>((resolve) => { release = resolve; });
		let writes = 0;
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.hostname !== "inbox.test") return route.abort();
			if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root" style="height:615px"></div></body></html>' });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", username: "reader" } });
			if (url.pathname === "/gotham/api/users/me/prefs") {
				if (route.request().method() === "PUT") {
					writes++;
					await hold;
					return route.fulfill({ json: route.request().postDataJSON() });
				}
				return route.fulfill({ json: { muted: [], feedChannels: {} } });
			}
			if (url.pathname === "/gotham/api/v1/boards") return route.fulfill({ json: { data: [{ id: "board", name: "Facilities", cards: [{ id: "a", title: "Review inspection notes", assignee: "reader", stage: "todo", created: "2023-06-15T19:59:00Z" }] }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://inbox.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/inbox.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const openDialog = async () => {
			await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click({ button: "right" });
			await page.getByRole("menuitem", { name: "Move to channel" }).hover();
			await page.getByRole("menuitem", { name: "New channel..." }).click();
		};
		await openDialog();
		const dialog = page.getByRole("dialog", { name: "New channel" });
		expect(await dialog.getByRole("button", { name: "Close", exact: true }).count()).toBe(1);
		await page.getByLabel("Channel name").fill("Discarded draft");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await dialog.waitFor({ state: "hidden" });
		expect(await page.locator(".gx-ib-feed", { hasText: "Workbench" }).evaluate((element) => element === document.activeElement)).toBe(true);
		await openDialog();
		await dialog.getByRole("button", { name: "Cancel", exact: true }).evaluate((element) => {
			(element as HTMLButtonElement).click();
			queueMicrotask(() => document.querySelector<HTMLButtonElement>('button[aria-label="List actions"]')?.focus());
		});
		await dialog.waitFor({ state: "hidden" });
		expect(await page.getByRole("button", { name: "List actions" }).evaluate((element) => element === document.activeElement)).toBe(true);
		for (const key of ["Tab", "Shift+Tab"]) {
			await openDialog();
			await page.getByLabel("Channel name").focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press(key);
			expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(false);
			await dialog.waitFor({ state: "hidden" });
			expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
		}
		await openDialog();
		expect(await page.getByLabel("Channel name").inputValue()).toBe("");
		await page.getByLabel("Channel name").fill("Operations");
		await page.getByLabel("Channel name").dispatchEvent("keydown", { key: "Escape", isComposing: true, keyCode: 229, bubbles: true, cancelable: true });
		await page.getByLabel("Channel name").dispatchEvent("keydown", { key: "Escape", isComposing: false, keyCode: 229, bubbles: true, cancelable: true });
		await page.waitForTimeout(150);
		expect(await dialog.isVisible()).toBe(true);
		await page.getByLabel("Channel name").dispatchEvent("keydown", { key: "Enter", isComposing: true, keyCode: 229, bubbles: true, cancelable: true });
		await page.getByLabel("Channel name").dispatchEvent("keydown", { key: "Enter", isComposing: false, keyCode: 229, bubbles: true, cancelable: true });
		await page.waitForTimeout(150);
		expect(writes).toBe(0);
		expect(await page.getByLabel("Channel name").isEnabled()).toBe(true);
		await dialog.getByRole("button", { name: "Create", exact: true }).click();
		const saving = page.getByRole("button", { name: "Saving channel" });
		await saving.waitFor();
		expect(await saving.evaluate((element) => element === document.activeElement)).toBe(true);
		await saving.press("Enter");
		expect(writes).toBe(1);
		expect(await dialog.getByRole("button", { name: "Close", exact: true }).count()).toBe(0);
		expect(await dialog.getByRole("button", { name: "Cancel", exact: true }).isDisabled()).toBe(true);
		await page.keyboard.press("Escape");
		expect(await dialog.isVisible()).toBe(true);
		expect(writes).toBe(1);
		release();
		await dialog.waitFor({ state: "hidden" });
		await page.locator(".gx-ib-group-head", { hasText: "Operations" }).waitFor();
		expect(writes).toBe(1);
	} finally {
		release();
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);

test("group by menu shares header popover keyboard navigation, boundary tab exit and popstate dismissal", async () => {
	const directory = await mkdtemp(join(tmpdir(), "inbox-group-state-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {Inbox} from ${JSON.stringify(resolve(root, "web/gotham/inbox.tsx"))}; createRoot(document.getElementById("root")).render(<Inbox/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("Inbox bundle missing");
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.hostname !== "inbox.test") return route.abort();
			if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root" style="height:615px"></div></body></html>' });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", username: "reader" } });
			if (url.pathname === "/gotham/api/users/me/prefs") return route.fulfill({ json: { muted: [], feedChannels: {} } });
			if (url.pathname === "/gotham/api/v1/boards") return route.fulfill({ json: { data: [{ id: "board", name: "Facilities", cards: [{ id: "a", title: "Review inspection notes", assignee: "reader", stage: "todo", created: "2023-06-15T19:59:00Z" }] }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://inbox.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/inbox.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const group = page.getByRole("button", { name: "Group by", exact: true });
		await group.waitFor();
		await group.focus();
		await group.press("Enter");
		const noGroups = page.getByRole("menuitem", { name: "No groups", exact: true });
		const byFeed = page.getByRole("menuitem", { name: "By feed", exact: true });
		await noGroups.waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "No groups", undefined, { timeout: 1500 });
		await page.keyboard.press("ArrowDown");
		expect(await byFeed.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Tab");
		await byFeed.waitFor({ state: "detached", timeout: 3000 });
		expect(await group.getAttribute("aria-expanded")).toBe("false");
		expect(await page.evaluate(() => document.activeElement !== document.body && !document.activeElement?.closest(".bp6-popover-content"))).toBe(true);
		await group.click();
		await noGroups.waitFor();
		await page.evaluate(() => dispatchEvent(new PopStateEvent("popstate")));
		await noGroups.waitFor({ state: "detached", timeout: 3000 });
		expect(await group.getAttribute("aria-expanded")).toBe("false");
		await group.focus();
		await page.keyboard.down("Space");
		await noGroups.waitFor();
		await byFeed.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		await byFeed.waitFor({ state: "detached", timeout: 3000 });
		expect(await group.getAttribute("aria-expanded")).toBe("false");
		await page.locator(".gx-ib-open").first().click();
		await page.getByRole("heading", { name: "Review inspection notes" }).waitFor();
		await page.emulateMedia({ forcedColors: "active" });
		for (const scheme of ["dark", "light"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme: scheme });
			expect(await page.locator(".gx-ib-item.gx-active").evaluate((element) => [getComputedStyle(element).borderLeftStyle, getComputedStyle(element).borderLeftWidth])).toEqual(["solid", "3px"]);
			expect(await page.locator(".gx-ib-view.gx-active").evaluate((element) => [getComputedStyle(element).borderLeftStyle, getComputedStyle(element).borderLeftWidth])).toEqual(["solid", "3px"]);
		}
		await page.locator(".gx-ib-feed", { hasText: "Workbench" }).click();
		const feedSearch = page.getByLabel("Search for feeds");
		await feedSearch.focus();
		await page.keyboard.press("Tab");
		await page.keyboard.press("Shift+Tab");
		for (const scheme of ["dark", "light"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme: scheme });
			expect(await page.locator(".gx-ib-feed.gx-active").evaluate((element) => [getComputedStyle(element).borderLeftStyle, getComputedStyle(element).borderLeftWidth])).toEqual(["solid", "3px"]);
			expect(await feedSearch.evaluate((element) => [getComputedStyle(element).outlineStyle, getComputedStyle(element).outlineWidth])).toEqual(["solid", "2px"]);
		}
		await page.getByRole("button", { name: /^Filters/ }).click();
		const filterInput = page.getByLabel("Filter messages");
		await filterInput.waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Filter messages", undefined, { timeout: 1500 });
		expect(await filterInput.evaluate((element) => [getComputedStyle(element).outlineStyle, getComputedStyle(element).outlineWidth])).toEqual(["solid", "2px"]);
		await filterInput.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true });
		await page.waitForTimeout(150);
		expect(await filterInput.isVisible()).toBe(true);
		await filterInput.dispatchEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true });
		await page.waitForTimeout(150);
		expect(await filterInput.isVisible()).toBe(true);
		await page.keyboard.press("Escape");
		await filterInput.waitFor({ state: "detached", timeout: 3000 });
		await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });
		expect(await page.locator(".gx-ib-feed.gx-active").evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe("0px");
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);

test("new channel styles disabled Create and isolates dialog errors from list errors", async () => {
	const directory = await mkdtemp(join(tmpdir(), "inbox-channel-error-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {Inbox} from ${JSON.stringify(resolve(root, "web/gotham/inbox.tsx"))}; createRoot(document.getElementById("root")).render(<Inbox/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("Inbox bundle missing");
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.hostname !== "inbox.test") return route.abort();
			if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root" style="height:615px"></div></body></html>' });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", username: "reader" } });
			if (url.pathname === "/gotham/api/users/me/prefs") {
				if (route.request().method() === "PUT") return route.fulfill({ status: 500, json: { errorName: "SaveFailed" } });
				return route.fulfill({ json: { muted: [], feedChannels: {} } });
			}
			if (url.pathname === "/gotham/api/v1/boards") return route.fulfill({ json: { data: [{ id: "board", name: "Facilities", cards: [{ id: "a", title: "Review inspection notes", assignee: "reader", stage: "todo", created: "2023-06-15T19:59:00Z" }] }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://inbox.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/inbox.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const feed = page.locator(".gx-ib-feed", { hasText: "Workbench" });
		await feed.waitFor();
		await feed.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mute feed", exact: true }).click();
		await page.locator(".gx-ib-items .gx-ib-stale").waitFor();
		const openDialog = async () => {
			await feed.click({ button: "right" });
			await page.getByRole("menuitem", { name: "Move to channel" }).hover();
			await page.getByRole("menuitem", { name: "New channel..." }).click();
		};
		await openDialog();
		const dialog = page.getByRole("dialog", { name: "New channel" });
		expect(await dialog.getByRole("alert").count()).toBe(0);
		const create = dialog.getByRole("button", { name: "Create", exact: true });
		expect(await create.getAttribute("aria-disabled")).toBe("true");
		expect(await create.evaluate((element) => [element.classList.contains("bp6-disabled"), getComputedStyle(element).cursor])).toEqual([true, "not-allowed"]);
		await page.getByLabel("Channel name").fill("Operations");
		expect(await create.getAttribute("aria-disabled")).toBe("false");
		expect(await create.evaluate((element) => [element.classList.contains("bp6-disabled"), getComputedStyle(element).cursor])).toEqual([false, "pointer"]);
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await dialog.waitFor({ state: "hidden" });
		await page.locator(".gx-ib-items .gx-ib-stale").getByRole("button", { name: "Dismiss", exact: true }).click();
		expect(await page.locator(".gx-ib-items .gx-ib-stale").count()).toBe(0);
		await openDialog();
		await page.getByLabel("Channel name").fill("Operations");
		await create.click();
		await dialog.getByRole("alert").filter({ hasText: "Could not save that change" }).waitFor();
		expect(await page.locator(".gx-ib-items .gx-ib-stale").count()).toBe(0);
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await dialog.waitFor({ state: "hidden" });
		expect(await page.locator(".gx-ib-items .gx-ib-stale").count()).toBe(0);
		await openDialog();
		expect(await dialog.getByRole("alert").count()).toBe(0);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);

test("context menus disable no-op read actions, navigate with arrows, exit cleanly and close on popstate", async () => {
	const directory = await mkdtemp(join(tmpdir(), "inbox-context-states-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {Inbox} from ${JSON.stringify(resolve(root, "web/gotham/inbox.tsx"))}; createRoot(document.getElementById("root")).render(<Inbox/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("Inbox bundle missing");
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.hostname !== "inbox.test") return route.abort();
			if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root" style="height:615px"></div></body></html>' });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", username: "reader" } });
			if (url.pathname === "/gotham/api/users/me/prefs") return route.fulfill({ json: { muted: [], feedChannels: {} } });
			if (url.pathname === "/gotham/api/v1/notifications" && route.request().method() === "POST") return route.fulfill({ json: { id: "state-1", ...route.request().postDataJSON() } });
			if (url.pathname === "/gotham/api/v1/boards") return route.fulfill({ json: { data: [{ id: "board", name: "Facilities", cards: [{ id: "a", title: "Review inspection notes", assignee: "reader", stage: "todo", created: "2023-06-15T19:59:00Z" }] }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://inbox.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/inbox.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const feed = page.locator(".gx-ib-feed", { hasText: "Workbench" });
		const row = page.locator(".gx-ib-open").first();
		await row.waitFor();
		await feed.click({ button: "right" });
		const markFeedRead = page.getByRole("menuitem", { name: "Mark feed as read", exact: true });
		const markFeedUnread = page.getByRole("menuitem", { name: "Mark feed as unread", exact: true });
		await markFeedRead.waitFor();
		expect(await markFeedRead.getAttribute("aria-disabled")).not.toBe("true");
		expect(await markFeedUnread.getAttribute("aria-disabled")).toBe("true");
		await page.keyboard.press("Escape");
		await markFeedRead.waitFor({ state: "detached", timeout: 3000 });
		await row.click();
		await page.getByRole("heading", { name: "Review inspection notes" }).waitFor();
		await feed.click({ button: "right" });
		await markFeedRead.waitFor();
		expect(await markFeedRead.getAttribute("aria-disabled")).toBe("true");
		expect(await markFeedUnread.getAttribute("aria-disabled")).not.toBe("true");
		await page.evaluate(() => dispatchEvent(new PopStateEvent("popstate")));
		await markFeedRead.waitFor({ state: "detached", timeout: 3000 });
		await feed.focus();
		await page.keyboard.press("Shift+F10");
		const muteFeed = page.getByRole("menuitem", { name: "Mute feed", exact: true });
		await muteFeed.waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Mute feed", undefined, { timeout: 1500 });
		await muteFeed.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true });
		await page.waitForTimeout(150);
		expect(await muteFeed.isVisible()).toBe(true);
		await muteFeed.dispatchEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true });
		await page.waitForTimeout(150);
		expect(await muteFeed.isVisible()).toBe(true);
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowRight");
		const newChannelItem = page.getByRole("menuitem", { name: "New channel...", exact: true });
		await newChannelItem.waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "New channel...", undefined, { timeout: 1500 });
		await page.keyboard.press("Escape");
		await muteFeed.waitFor({ state: "detached", timeout: 3000 });
		expect(await feed.evaluate((element) => element === document.activeElement)).toBe(true);
		await feed.focus();
		await page.keyboard.press("Shift+F10");
		await muteFeed.waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Mute feed", undefined, { timeout: 1500 });
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await muteFeed.waitFor({ state: "detached", timeout: 3000 });
		expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
		await row.focus();
		await page.keyboard.press("Shift+F10");
		const openItem = page.getByRole("menuitem", { name: "Open in Workbench", exact: true });
		await openItem.waitFor();
		expect(await page.getByRole("menuitem", { name: "Mark Workbench as read", exact: true }).getAttribute("aria-disabled")).toBe("true");
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Open in Workbench", undefined, { timeout: 1500 });
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover-content")))).toBe(false);
		await openItem.waitFor({ state: "detached", timeout: 3000 });
		expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
		await row.click({ button: "right" });
		await openItem.waitFor();
		await page.evaluate(() => dispatchEvent(new PopStateEvent("popstate")));
		await openItem.waitFor({ state: "detached", timeout: 3000 });
		await row.focus();
		await page.keyboard.press("Shift+F10");
		await openItem.waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Open in Workbench", undefined, { timeout: 1500 });
		await page.keyboard.press("Shift+Tab");
		await openItem.waitFor({ state: "detached", timeout: 3000 });
		expect(await page.evaluate(() => document.activeElement !== document.body && !document.activeElement?.closest(".bp6-popover-content"))).toBe(true);
		await row.focus();
		await page.keyboard.press("Shift+F10");
		await openItem.waitFor();
		await page.getByRole("menuitem", { name: "Show only Workbench", exact: true }).focus();
		await page.keyboard.press("Tab");
		await openItem.waitFor({ state: "detached", timeout: 3000 });
		expect(await page.evaluate(() => document.activeElement !== document.body && !document.activeElement?.closest(".bp6-popover-content"))).toBe(true);
		const targetGroup = page.locator(".gx-ib-group-head", { hasText: "Chat feeds" });
		await feed.evaluate((element) => {
			const dt = new DataTransfer();
			element.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }));
		});
		await targetGroup.evaluate((element) => {
			const dt = new DataTransfer();
			element.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
		});
		expect(await targetGroup.evaluate((element) => [element.classList.contains("gx-active"), getComputedStyle(element).backgroundColor, getComputedStyle(element).color])).toEqual([true, "rgb(67, 75, 86)", "rgb(148, 168, 195)"]);
		await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
		expect(await targetGroup.evaluate((element) => [getComputedStyle(element).borderLeftStyle, getComputedStyle(element).borderLeftWidth])).toEqual(["solid", "3px"]);
		await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);

test("detail toolbar tooltips do not intercept underlying clicks and dismiss on Escape when focused", async () => {
	const directory = await mkdtemp(join(tmpdir(), "inbox-tooltip-states-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {Inbox} from ${JSON.stringify(resolve(root, "web/gotham/inbox.tsx"))}; createRoot(document.getElementById("root")).render(<Inbox/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("Inbox bundle missing");
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.hostname !== "inbox.test") return route.abort();
			if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root" style="height:615px"></div></body></html>' });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", username: "reader" } });
			if (url.pathname === "/gotham/api/users/me/prefs") return route.fulfill({ json: { muted: [], feedChannels: {} } });
			if (url.pathname === "/gotham/api/v1/notifications" && route.request().method() === "POST") return route.fulfill({ json: { id: "state-1", ...route.request().postDataJSON() } });
			if (url.pathname === "/gotham/api/v1/boards") return route.fulfill({ json: { data: [{ id: "board", name: "Facilities", cards: [{ id: "a", title: "Review inspection notes", assignee: "reader", stage: "todo", created: "2023-06-15T19:59:00Z" }] }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://inbox.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/inbox.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		await page.locator(".gx-ib-open").first().click();
		await page.getByRole("heading", { name: "Review inspection notes" }).waitFor();
		const archive = page.getByRole("button", { name: "Archive", exact: true });
		const feedSearch = page.getByLabel("Search for feeds");
		await feedSearch.focus();
		await archive.hover();
		const tip = page.locator(".bp6-tooltip").getByText("Archive (e)");
		await tip.waitFor();
		await page.evaluate(() => {
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
			const legacy = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
			Object.defineProperty(legacy, "keyCode", { value: 229 });
			document.dispatchEvent(legacy);
		});
		await page.waitForTimeout(150);
		expect(await tip.isVisible()).toBe(true);
		await feedSearch.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true });
		await feedSearch.dispatchEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true });
		await page.waitForTimeout(150);
		expect(await tip.isVisible()).toBe(true);
		expect(await feedSearch.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.evaluate(() => {
			const box = document.querySelector(".bp6-tooltip")?.getBoundingClientRect();
			if (!box) return false;
			const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
			return Boolean(hit && !hit.closest(".bp6-tooltip") && hit.closest(".gx-ib"));
		})).toBe(true);
		await page.mouse.move(10, 10);
		await tip.waitFor({ state: "detached", timeout: 3000 });
		await archive.focus();
		await tip.waitFor();
		await archive.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true });
		await page.waitForTimeout(150);
		expect(await tip.isVisible()).toBe(true);
		await archive.dispatchEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true });
		await page.waitForTimeout(150);
		expect(await tip.isVisible()).toBe(true);
		await page.keyboard.press("Escape");
		await tip.waitFor({ state: "detached", timeout: 3000 });
		expect(await archive.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.getByRole("heading", { name: "Review inspection notes" }).count()).toBe(1);
		await page.keyboard.press("Escape");
		await page.getByRole("heading", { name: "No message selected" }).waitFor();
		await page.locator(".gx-ib-open").first().click();
		await page.getByRole("heading", { name: "Review inspection notes" }).waitFor();
		await archive.hover();
		await tip.waitFor();
		await archive.click();
		await page.getByRole("heading", { name: "No message selected" }).waitFor();
		await page.mouse.move(10, 10);
		await page.getByRole("button", { name: "Inbox settings", exact: true }).click();
		await page.getByRole("menuitem", { name: "Show starred and archived", exact: true }).click();
		await page.getByRole("button", { name: "Archived", exact: true }).click();
		await page.locator(".gx-ib-open").first().click();
		await page.getByRole("heading", { name: "Review inspection notes" }).waitFor();
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
