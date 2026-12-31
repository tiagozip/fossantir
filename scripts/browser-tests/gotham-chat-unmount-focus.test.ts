import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("cancelling a quote reply, closing inline edit and closing a thread return focus to the conversation", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.route("**/gotham/api/v1/messages", (route) =>
			route.fulfill({ json: { data: [{ id: "m1", channel: "fixture-room", author: "states", text: "Initial report", createdAt: "2025-01-01T10:00:00Z" }] } }),
		);
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const message = page.locator("#gx-msg-m1");
		await message.hover();
		await message.getByRole("button", { name: "Quote reply" }).click();
		const room = page.getByRole("region", { name: "Messages" });
		const composer = room.getByRole("textbox", { name: "Message", exact: true });
		await composer.fill("Keep this draft");
		const cancel = room.getByRole("button", { name: "Cancel reply" });
		await cancel.focus();
		await page.keyboard.press("Enter");
		await cancel.waitFor({ state: "hidden" });
		expect(await composer.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await composer.inputValue()).toBe("Keep this draft");

		await composer.fill("");
		await composer.press("ArrowUp");
		const editor = room.getByRole("textbox", { name: "Edit message", exact: true });
		await editor.waitFor();
		await editor.press("Escape");
		await editor.waitFor({ state: "hidden" });
		expect(await composer.evaluate((el) => el === document.activeElement)).toBe(true);

		await message.hover();
		await message.getByRole("button", { name: "Reply in thread" }).click();
		const threadAside = page.locator(".gx-ch-thread");
		await threadAside.waitFor();
		const closePanel = threadAside.getByRole("button", { name: "Close panel" });
		await closePanel.focus();
		await page.keyboard.press("Enter");
		await threadAside.waitFor({ state: "hidden" });
		expect(await composer.evaluate((el) => el === document.activeElement)).toBe(true);
	});
}, 60_000);
