import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };
const messages = [{ id: "m1", channel: "fixture-room", author: "states", text: "a note", createdAt: "2025-01-02T10:00:00Z" }];

const ready = async (page: Page, forced: boolean) => {
	if (forced) await page.emulateMedia({ forcedColors: "active" });
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: messages } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.locator("#gx-msg-m1").waitFor();
};

const shell = (page: Page, selector: string) => page.locator(selector).evaluate((el) => ({ style: getComputedStyle(el).outlineStyle, width: getComputedStyle(el).outlineWidth }));

const fromChannelMenu = async (page: Page, item: string) => {
	await page.getByRole("button", { name: "Channel actions" }).click();
	await page.getByText(item, { exact: true }).click();
};

test("chat dialogs and delete alerts keep a visible edge in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await ready(page, true);
		const solid = { style: "solid", width: "1px" };
		await fromChannelMenu(page, "Rename channel");
		await page.locator(".gx-ch-dialog.bp6-dialog").waitFor();
		expect(await shell(page, ".gx-ch-dialog.bp6-dialog")).toEqual(solid);
		expect(await page.locator(".gx-ch-dialog .bp6-dialog-header").evaluate((el) => ({ style: getComputedStyle(el).borderBottomStyle, width: getComputedStyle(el).borderBottomWidth }))).toEqual(solid);
		await page.keyboard.press("Escape");
		await page.locator(".gx-ch-dialog.bp6-dialog").waitFor({ state: "detached" });
		await fromChannelMenu(page, "Manage members");
		await page.locator(".gx-ch-dialog.bp6-dialog").waitFor();
		expect(await shell(page, ".gx-ch-dialog.bp6-dialog")).toEqual(solid);
		await page.locator(".gx-ch-dialog .bp6-dialog-close-button").click();
		await page.locator(".gx-ch-dialog.bp6-dialog").waitFor({ state: "detached" });
		await page.getByText("a note", { exact: true }).click({ button: "right" });
		await page.getByText("Delete message", { exact: true }).click();
		await page.locator(".gx-ch-dialog.bp6-alert").waitFor();
		expect(await shell(page, ".gx-ch-dialog.bp6-alert")).toEqual(solid);
	});
}, 240_000);

test("chat dialogs keep their normal paint outside forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await ready(page, false);
		await fromChannelMenu(page, "Rename channel");
		await page.locator(".gx-ch-dialog.bp6-dialog").waitFor();
		expect((await shell(page, ".gx-ch-dialog.bp6-dialog")).style).toBe("none");
		expect(await page.locator(".gx-ch-dialog .bp6-dialog-header").evaluate((el) => getComputedStyle(el).borderBottomStyle)).toBe("none");
	});
}, 180_000);
