import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const origin = "http://localhost:8930";

test("a failed message deletion keeps the confirmation and succeeds on retry", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		const me = { id: "states" };
		const channel = { id: "fixture-room", name: "Fixture room", kind: "channel", createdAt: "2025-01-01T00:00:00Z" };
		const message = { id: "fixture-message", channel: channel.id, author: me.id, text: "Delete this test message", createdAt: "2025-01-02T00:00:00Z" };
		await page.route("**/gotham/api/v1/channels", (route: { fulfill: (response: { json: unknown }) => Promise<void> }) => route.fulfill({ json: { data: [channel] } }));
		await page.route("**/gotham/api/v1/messages", (route: { fulfill: (response: { json: unknown }) => Promise<void> }) => route.fulfill({ json: { data: [message] } }));
		let attempts = 0;
		await page.route("**/gotham/api/v1/messages/fixture-message", (route: { fulfill: (response: { status: number; json?: unknown }) => Promise<void> }) => {
			attempts++;
			return route.fulfill(attempts === 1 ? { status: 503, json: {} } : { status: 204 });
		});
		await page.goto(`${origin}/workspace/gothamChatApp`);
		const messageText = page.getByText(message.text, { exact: true });
		await messageText.waitFor();
		await messageText.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete message" }).click();
		const dialog = page.getByRole("alertdialog");
		await dialog.waitFor();
		const deleteButton = dialog.getByRole("button", { name: "Delete", exact: true });
		await deleteButton.focus();
		await page.keyboard.press("Enter");
		await dialog.getByText("Could not delete this message. Try again.", { exact: true }).waitFor();
		expect(await deleteButton.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await dialog.isVisible()).toBe(true);
		expect(await messageText.isVisible()).toBe(true);
		expect(attempts).toBe(1);
		await dialog.getByRole("button", { name: "Delete", exact: true }).click();
		await dialog.waitFor({ state: "hidden" });
		await messageText.waitFor({ state: "hidden" });
		expect(attempts).toBe(2);
	});
}, 60_000);
