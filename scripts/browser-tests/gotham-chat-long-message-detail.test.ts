import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("contains unbroken message detail labels in room and multi-view", async () => {
	await withChatStatePage({ width: 320, height: 600 }, async (page) => {
		const displayName = "L".repeat(260);
		const sent = { channel: "fixture-room", createdAt: "2025-01-01T10:00:00Z" };
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [
			{ ...sent, id: "root", author: "long", text: "Pinned", pinned: true, mentions: [{ type: "facility", pk: "f1", title: displayName }] },
			{ ...sent, id: "system", author: "long", subject: "long", system: "invited", text: "" },
		] } }));
		await page.route("**/gotham/api/users/resolve", (route) => route.fulfill({ json: { data: { long: { id: "long", displayName } } } }));
		await page.goto("http://chat.test/workspace/gothamChatApp");
		const close = page.getByRole("button", { name: "Close panel", exact: true });
		if (await close.isVisible()) await close.click();
		await page.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
		await page.locator("#gx-msg-root").waitFor();
		expect(await page.locator(".gx-ch-stream").evaluate((stream) => stream.scrollWidth - stream.clientWidth)).toBe(0);
		expect(await page.locator(".gx-ch-system").evaluate((row) => row.scrollWidth - row.clientWidth)).toBe(0);
		expect(await page.locator(".gx-ch-card").evaluate((card) => card.scrollWidth - card.clientWidth)).toBe(0);
		expect(await page.locator(".gx-ch-card-body").getByText(`By ${displayName}`, { exact: true }).textContent()).toBe(`By ${displayName}`);

		await page.getByRole("button", { name: "Pinned messages" }).click();
		const pins = page.locator(".gx-ch-pins");
		await pins.waitFor();
		expect(await pins.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
		expect(await pins.locator(".gx-ch-pin").evaluate((pin) => pin.scrollWidth - pin.clientWidth)).toBe(0);
		expect(await pins.locator("b").textContent()).toBe(displayName);
		await page.keyboard.press("Escape");

		await page.setViewportSize({ width: 1094, height: 667 });
		await page.getByRole("button", { name: "Expand sidebar", exact: true }).click();
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View" }).click();
		await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
		const multi = page.locator(".gx-ch-multi-message").first();
		await multi.waitFor();
		expect(await multi.evaluate((message) => message.scrollWidth - message.clientWidth)).toBe(0);
		expect(await multi.locator(":scope > div > b").textContent()).toBe(displayName);
	});
});
