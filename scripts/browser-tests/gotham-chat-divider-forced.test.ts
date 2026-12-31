import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };
const second = { id: "other-room", name: "Other", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };
const messages = [
	{ id: "m1", channel: "fixture-room", author: "someone", text: "older note", pinned: true, createdAt: "2025-01-02T10:00:00Z" },
	{ id: "m2", channel: "fixture-room", author: "someone", text: "newer note", createdAt: "2025-01-03T10:00:00Z" },
];

const read = (el: Element, pseudo: string) => {
	const style = getComputedStyle(el, pseudo);
	return { style: style.borderTopStyle, width: style.borderTopWidth };
};

test("day and unread dividers and the pinned edge stay visible in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.emulateMedia({ forcedColors: "active" });
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: messages } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const day = page.locator(".gx-ch-day").first();
		await day.waitFor();
		expect(await day.evaluate(read, "::before")).toEqual({ style: "solid", width: "1px" });
		expect(await day.evaluate(read, "::after")).toEqual({ style: "solid", width: "1px" });
		await page.getByText("newer note", { exact: true }).click({ button: "right" });
		await page.getByText("Mark unread", { exact: true }).last().click();
		const unread = page.locator(".gx-ch-new-line");
		await unread.waitFor();
		expect(await unread.evaluate(read, "::before")).toEqual({ style: "solid", width: "1px" });
		const edge = (el: Element) => ({ style: getComputedStyle(el).borderLeftStyle, width: getComputedStyle(el).borderLeftWidth });
		expect(await page.locator("#gx-msg-m1").evaluate(edge)).toEqual({ style: "solid", width: "2px" });
		expect(await page.locator("#gx-msg-m2").evaluate(edge)).toEqual({ style: "none", width: "0px" });
	});
}, 180_000);

test("dividers keep their plain fill outside forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: messages } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const day = page.locator(".gx-ch-day").first();
		await day.waitFor();
		expect(await day.evaluate(read, "::before")).toEqual({ style: "none", width: "0px" });
	});
}, 180_000);

test("the unread count badge keeps its pill edge in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.emulateMedia({ forcedColors: "active" });
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel, second] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [...messages, { id: "o1", channel: "other-room", author: "someone", text: "unseen", createdAt: "2025-01-04T10:00:00Z" }] } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const badge = page.locator(".gx-ch-badge").first();
		await badge.waitFor();
		const box = await badge.evaluate((el) => ({ style: getComputedStyle(el).borderTopStyle, width: getComputedStyle(el).borderTopWidth, text: el.textContent }));
		expect(box).toEqual({ style: "solid", width: "1px", text: "1" });
	});
}, 180_000);

test("the thread reply count rule stays visible in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.emulateMedia({ forcedColors: "active" });
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: messages } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.locator("#gx-msg-m1").hover();
		await page.getByRole("button", { name: "Reply in thread" }).first().click();
		const count = page.locator(".gx-ch-thread-count");
		await count.waitFor();
		expect(await count.evaluate(read, "::after")).toEqual({ style: "solid", width: "1px" });
	});
}, 180_000);

test("the archived channel banner keeps its boundary in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.emulateMedia({ forcedColors: "active" });
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [{ ...channel, archived: true }] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: messages } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const banner = page.locator(".gx-ch-archived");
		await banner.waitFor();
		expect(await banner.evaluate((el) => ({ style: getComputedStyle(el).borderTopStyle, width: getComputedStyle(el).borderTopWidth }))).toEqual({ style: "solid", width: "1px" });
	});
}, 180_000);
