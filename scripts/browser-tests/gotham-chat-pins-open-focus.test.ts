import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };
const pins = [
	{ id: "m1", channel: "fixture-room", author: "states", text: "first pinned note", pinned: true, createdAt: "2025-01-02T00:00:00Z" },
	{ id: "m2", channel: "fixture-room", author: "states", text: "second pinned note", pinned: true, createdAt: "2025-01-03T00:00:00Z" },
];

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const open = async (page: Page, messages: unknown[]) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: messages } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.locator(".gx-ch-row").first().waitFor();
	await page.waitForTimeout(300);
	await page.getByRole("button", { name: "Pinned messages" }).focus();
	await page.keyboard.press("Enter");
	await page.locator(".gx-ch-pins").waitFor();
};

const active = (page: Page) => page.evaluate(() => ({ text: document.activeElement?.textContent?.trim() ?? "", pin: document.activeElement?.classList.contains("gx-ch-pin") ?? false }));

test("opening pinned messages by keyboard focuses the first pin", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await open(page, pins);
		await page.waitForFunction(() => document.activeElement?.classList.contains("gx-ch-pin"), undefined, { timeout: 3000 }).catch(() => undefined);
		const state = await active(page);
		expect(state.pin).toBe(true);
		expect(state.text).toContain("first pinned note");
	});
}, 60_000);

test("Enter on the first pin jumps to it and closes the popover", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await open(page, pins);
		await page.waitForFunction(() => document.activeElement?.classList.contains("gx-ch-pin"), undefined, { timeout: 3000 }).catch(() => undefined);
		await page.keyboard.press("Enter");
		await page.locator(".gx-ch-pins").waitFor({ state: "hidden" });
	});
}, 60_000);

test("an empty pinned popover opens and Escape still closes it", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await open(page, []);
		await page.getByText("Nothing is pinned in this channel.").waitFor();
		await page.keyboard.press("Escape");
		await page.locator(".gx-ch-pins").waitFor({ state: "hidden" });
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Pinned messages");
	});
}, 60_000);
