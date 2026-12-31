import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };
const message = { id: "m1", channel: "fixture-room", author: "states", text: "Delete this test message", createdAt: "2025-01-02T00:00:00Z" };

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const routes = async (page: Page) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [message] } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.locator(".gx-ch-row").first().waitFor();
};

test("Escape dismisses the delete message confirmation without deleting", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		let deleted = false;
		await page.route("**/gotham/api/v1/messages/m1", (route) => {
			deleted = true;
			return route.fulfill({ json: { data: {} } });
		});
		await routes(page);
		const messageText = page.getByText(message.text, { exact: true });
		await messageText.waitFor();
		await messageText.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete message" }).click();
		const alert = page.getByRole("alertdialog");
		await alert.waitFor();
		await page.keyboard.press("Escape");
		await alert.waitFor({ state: "hidden" });
		expect(await messageText.isVisible()).toBe(true);
		expect(deleted).toBe(false);
	});
}, 60_000);

test("Escape dismisses the delete channel confirmation without deleting", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		let deleted = false;
		await page.route("**/gotham/api/v1/channels/fixture-room", (route) => {
			if (route.request().method() === "DELETE") deleted = true;
			return route.fulfill({ json: { data: {} } });
		});
		await routes(page);
		await page.locator(".gx-ch-row").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete channel" }).click();
		const alert = page.getByRole("alertdialog");
		await alert.waitFor();
		await page.keyboard.press("Escape");
		await alert.waitFor({ state: "hidden" });
		expect(await page.locator(".gx-ch-row").count()).toBe(1);
		expect(deleted).toBe(false);
	});
}, 60_000);

