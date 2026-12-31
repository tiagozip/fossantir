import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };
const message = { id: "m1", channel: channel.id, author: "states", text: "Check alert close focus", createdAt: "2025-01-02T10:00:00Z" };

test("canceling or failing delete confirmations returns focus to the invoking control", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
		await page.route("**/gotham/api/v1/channels/fixture-room", (route) => route.fulfill({ status: 503, json: {} }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [message] } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const actions = page.getByRole("button", { name: "Channel actions", exact: true });
		await actions.waitFor();

		await actions.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Delete channel", exact: true }).click();
		const alert = page.getByRole("alertdialog");
		await alert.waitFor();
		await page.keyboard.press("Escape");
		await alert.waitFor({ state: "hidden" });
		expect(await actions.evaluate((element) => element === document.activeElement)).toBe(true);

		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Delete channel", exact: true }).click();
		await alert.waitFor();
		const confirmDelete = alert.getByRole("button", { name: "Delete channel", exact: true });
		await confirmDelete.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("alert").filter({ hasText: "Could not delete General." }).waitFor();
		await alert.waitFor({ state: "hidden" });
		expect(await actions.evaluate((element) => element === document.activeElement)).toBe(true);

		const more = page.getByRole("button", { name: "More actions", exact: true });
		await more.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Delete message", exact: true }).click();
		await alert.waitFor();
		await alert.getByRole("button", { name: "Cancel", exact: true }).click();
		await alert.waitFor({ state: "hidden" });
		expect(await more.evaluate((element) => element === document.activeElement)).toBe(true);
	});
}, 60_000);
