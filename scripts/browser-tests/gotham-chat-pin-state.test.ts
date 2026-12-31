import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const origin = "http://localhost:8930";

test("a failed pin can be dismissed without losing keyboard focus or claiming a successful pin", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		const channel = { id: "pin-room", name: "Pin room", kind: "channel", createdAt: "2025-01-01T00:00:00Z" };
		const message = { id: "pin-message", channel: channel.id, author: "someone", text: "Pin this test message", createdAt: "2025-01-02T00:00:00Z" };
		await page.route("**/gotham/api/v1/channels", (route: { fulfill: (response: { json: unknown }) => Promise<void> }) => route.fulfill({ json: { data: [channel] } }));
		await page.route("**/gotham/api/v1/messages", (route: { fulfill: (response: { json: unknown }) => Promise<void> }) => route.fulfill({ json: { data: [message] } }));
		let attempts = 0;
		await page.route("**/gotham/api/chat/messages/pin-message/pin", (route: { request: () => { postDataJSON: () => unknown }; fulfill: (response: { status?: number; json: unknown }) => Promise<void> }) => {
			attempts++;
			expect(route.request().postDataJSON()).toEqual({ pinned: true });
			return route.fulfill(attempts <= 2 ? { status: 503, json: {} } : { json: { ...message, pinned: true } });
		});
		await page.goto(`${origin}/workspace/gothamChatApp`);
		const text = page.getByText(message.text, { exact: true });
		await text.waitFor();
		await text.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Pin message", exact: true }).click();
		const alert = page.getByRole("alert");
		await alert.getByText("Could not pin this message.", { exact: false }).waitFor();
		expect(await page.locator(".gx-ch-msg.gx-pinned").count()).toBe(0);
		const dismiss = alert.getByRole("button", { name: "Dismiss", exact: true });
		await dismiss.focus();
		await page.keyboard.press("Enter");
		await alert.waitFor({ state: "hidden" });
		const pins = page.getByRole("button", { name: "Pinned messages", exact: true });
		expect(await pins.evaluate((el) => el === document.activeElement)).toBe(true);
		await text.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Pin message", exact: true }).click();
		await alert.waitFor();
		const retry = alert.getByRole("button", { name: "Try again", exact: true });
		await retry.focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-ch-msg.gx-pinned").waitFor();
		expect(await pins.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(attempts).toBe(3);
		expect(await alert.count()).toBe(0);
	});
}, 60_000);
