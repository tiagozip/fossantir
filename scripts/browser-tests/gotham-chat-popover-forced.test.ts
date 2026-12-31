import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };
const messages = [{ id: "m1", channel: "fixture-room", author: "states", text: "pinned note", pinned: true, createdAt: "2025-01-02T10:00:00Z" }];

const edge = (page: Page) => page.locator(".bp6-popover-content").last().evaluate((el) => ({ style: getComputedStyle(el).outlineStyle, width: getComputedStyle(el).outlineWidth }));

const close = async (page: Page) => {
	await page.keyboard.press("Escape");
	await page.locator(".bp6-popover:not(.bp6-tooltip) .bp6-popover-content").first().waitFor({ state: "detached" });
};

const open = async (page: Page, forced: boolean) => {
	if (forced) await page.emulateMedia({ forcedColors: "active" });
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: messages } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.locator("#gx-msg-m1").waitFor();
};

test("chat menus and popovers keep a visible edge in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await open(page, true);
		const solid = { style: "solid", width: "1px" };
		for (const name of ["Channel actions", "Pinned messages", "Insert emoji"]) {
			await page.getByRole("button", { name, exact: true }).click();
			await page.locator(".bp6-popover-content").last().waitFor();
			expect(await edge(page)).toEqual(solid);
			await close(page);
		}
		const bar = page.locator(".gx-ch-menubar");
		for (const name of ["Edit", "View", "Window"]) {
			await bar.getByRole("button", { name, exact: true }).click();
			await page.locator(".bp6-popover-content .bp6-menu").last().waitFor();
			expect(await edge(page)).toEqual(solid);
			await close(page);
		}
		await page.getByText("pinned note", { exact: true }).click({ button: "right" });
		await page.locator(".gx-ch-context-menu .bp6-menu").waitFor();
		expect(await edge(page)).toEqual(solid);
		await close(page);
		await page.getByRole("button", { name: "General" }).first().click({ button: "right" });
		await page.locator(".gx-ch-context-menu .bp6-menu").waitFor();
		expect(await edge(page)).toEqual(solid);
	});
}, 240_000);

test("chat popovers keep their normal edge outside forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await open(page, false);
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.locator(".bp6-popover-content").last().waitFor();
		expect((await edge(page)).style).toBe("none");
	});
}, 180_000);

test("mention suggestions keep a visible edge and a distinct active row in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.emulateMedia({ forcedColors: "active" });
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [
			{ id: "suggest-1", username: "alice", displayName: "Alice", active: true },
			{ id: "suggest-2", username: "bob", displayName: "Bob", active: true },
		] } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const input = page.getByRole("textbox", { name: "Message", exact: true });
		await input.waitFor();
		await input.fill("@");
		await page.getByRole("menuitem", { name: /Alice/ }).waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-search-menu .bp6-active"));
		expect(await edge(page)).toEqual({ style: "solid", width: "1px" });
		const paint = (name: RegExp) => page.getByRole("menuitem", { name }).evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, outline: getComputedStyle(el).outlineStyle }));
		const active = await paint(/Alice/);
		const idle = await paint(/Bob/);
		expect(JSON.stringify(active)).not.toBe(JSON.stringify(idle));
	});
}, 180_000);

test("the hover action strip and inline edit field keep their boundary in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await open(page, true);
		await page.locator("#gx-msg-m1").hover();
		const strip = page.locator("#gx-msg-m1 .gx-ch-actions");
		await strip.waitFor();
		await page.waitForFunction(() => getComputedStyle(document.querySelector("#gx-msg-m1 .gx-ch-actions") as Element).opacity === "1");
		expect(await strip.evaluate((el) => ({ style: getComputedStyle(el).outlineStyle, width: getComputedStyle(el).outlineWidth, opacity: getComputedStyle(el).opacity }))).toEqual({ style: "solid", width: "1px", opacity: "1" });
		await page.getByRole("button", { name: "Edit message" }).click();
		const field = page.locator(".gx-ch-edit textarea");
		await field.waitFor();
		expect(await field.evaluate((el) => ({ style: getComputedStyle(el).borderTopStyle, width: getComputedStyle(el).borderTopWidth }))).toEqual({ style: "solid", width: "1px" });
	});
}, 180_000);

test("the hover strip and inline edit keep their normal paint outside forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await open(page, false);
		await page.locator("#gx-msg-m1").hover();
		const strip = page.locator("#gx-msg-m1 .gx-ch-actions");
		await strip.waitFor();
		expect(await strip.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
		await page.getByRole("button", { name: "Edit message" }).click();
		expect(await page.locator(".gx-ch-edit textarea").evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("none");
	});
}, 180_000);

test("tooltips and the jump to latest button keep a boundary in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.emulateMedia({ forcedColors: "active" });
		const many = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, channel: "fixture-room", author: "states", text: `message number ${i}`, createdAt: `2025-01-02T00:${String(i).padStart(2, "0")}:00Z` }));
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: many } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByText("message number 39").first().waitFor();
		await page.getByRole("button", { name: "Members", exact: true }).hover();
		const tip = page.locator(".gx-ch-tooltip .bp6-popover-content");
		await tip.waitFor();
		expect(await tip.evaluate((el) => ({ style: getComputedStyle(el).outlineStyle, width: getComputedStyle(el).outlineWidth }))).toEqual({ style: "solid", width: "1px" });
		await page.mouse.move(5, 790);
		await page.evaluate(() => {
			for (const node of document.querySelectorAll<HTMLElement>("div")) if (node.scrollHeight > node.clientHeight + 200 && getComputedStyle(node).overflowY !== "visible") node.scrollTop = 0;
		});
		const jump = page.getByRole("button", { name: "Jump to latest" });
		await jump.waitFor();
		expect(await jump.evaluate((el) => ({ style: getComputedStyle(el).outlineStyle, width: getComputedStyle(el).outlineWidth }))).toEqual({ style: "solid", width: "1px" });
	});
}, 180_000);
