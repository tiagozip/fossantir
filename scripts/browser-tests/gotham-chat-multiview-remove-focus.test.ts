import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const chans = ["Alpha", "Bravo", "Charlie"].map((name, index) => ({ id: name.toLowerCase(), name, kind: "channel", members: ["states"], createdBy: "states", createdAt: `2025-01-0${index + 1}T00:00:00Z` }));

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const openMulti = async (page: Page) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: chans } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [] } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.locator(".gx-ch-row").first().waitFor();
	await page.locator(".gx-ch-menubar").getByRole("button", { name: "View" }).click();
	await page.getByRole("menuitem", { name: "Multi-view" }).click();
	await page.locator(".gx-ch-multi-room").nth(2).waitFor();
};

const removeLabel = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName ?? "");

const removeByKeyboard = async (page: Page, name: string) => {
	await page.getByRole("button", { name: `Remove ${name} from multi-view` }).focus();
	await page.keyboard.press("Enter");
	await page.locator(".gx-ch-multi-room", { has: page.getByRole("heading", { name }) }).waitFor({ state: "detached" }).catch(() => undefined);
	await page.waitForTimeout(150);
};

test("removing a middle room by keyboard moves focus to the next room's remove button", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await openMulti(page);
		await removeByKeyboard(page, "Bravo");
		expect(await removeLabel(page)).toBe("Remove Charlie from multi-view");
	});
}, 60_000);

test("removing the last room by keyboard moves focus to the previous room's remove button", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await openMulti(page);
		await removeByKeyboard(page, "Charlie");
		expect(await removeLabel(page)).toBe("Remove Bravo from multi-view");
	});
}, 60_000);

test("removing the only remaining room by keyboard leaves focus on Exit multi-view and exiting returns focus to the View button", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await openMulti(page);
		await removeByKeyboard(page, "Charlie");
		await removeByKeyboard(page, "Bravo");
		await removeByKeyboard(page, "Alpha");
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Exit multi-view");
		await page.keyboard.press("Enter");
		const view = page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true });
		await view.waitFor();
		await page.locator('.gx-ch-menubar button:focus').filter({ hasText: /^View$/ }).waitFor({ timeout: 5000 });
		expect(await view.evaluate((el) => el === document.activeElement)).toBe(true);
	});
}, 60_000);
