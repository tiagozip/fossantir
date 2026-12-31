import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "a", name: "Alpha", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const start = async (page: Page, item: string) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [] } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.locator(".gx-ch-row").first().waitFor();
	await page.locator(".gx-ch-menubar").getByRole("button", { name: "Edit" }).click();
	await page.getByRole("menuitem", { name: item }).click();
	await page.locator(".gx-ch-new").waitFor();
};

const settledPlaceholder = async (page: Page, placeholder: string) => {
	await page.waitForFunction((want) => document.activeElement?.getAttribute("placeholder") === want, placeholder, { timeout: 4000 }).catch(() => undefined);
	await page.waitForTimeout(500);
	return page.evaluate(() => document.activeElement?.getAttribute("placeholder") ?? document.activeElement?.tagName ?? "");
};

test("New channel from the Edit menu leaves focus in the channel name field", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await start(page, "New channel");
		expect(await settledPlaceholder(page, "Channel name")).toBe("Channel name");
	});
}, 60_000);

test("Escape from a new channel returns focus to the New channel trigger", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await start(page, "New channel");
		await settledPlaceholder(page, "Channel name");
		await page.keyboard.press("Escape");
		const trigger = page.getByRole("button", { name: "New channel", exact: true });
		expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.getByPlaceholder("Channel name").count()).toBe(0);
	});
}, 60_000);

test("New direct message from the Edit menu leaves focus in the person field", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await start(page, "New direct message");
		expect(await settledPlaceholder(page, "Message a person")).toBe("Message a person");
	});
}, 60_000);

test("typing goes straight into the new channel field without clicking it", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await start(page, "New channel");
		await settledPlaceholder(page, "Channel name");
		await page.keyboard.type("Logistics");
		expect(await page.getByPlaceholder("Channel name").inputValue()).toBe("Logistics");
	});
}, 60_000);
