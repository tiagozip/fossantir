import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdAt: "2025-01-01T00:00:00Z" };
const message = { id: "m1", channel: channel.id, author: "states", text: "Hello there", createdAt: "2025-01-02T10:00:00Z" };

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const routes = async (page: Page) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [message] } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.getByText("Hello there", { exact: true }).waitFor();
};

const active = (page: Page) => page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");

const menus: Record<string, { open: (page: Page) => Promise<void>; first: string; second: string; last: string }> = {
	Edit: { open: (page) => page.locator(".gx-ch-menubar").getByRole("button", { name: "Edit" }).click(), first: "New channel", second: "New direct message", last: "Archive channel" },
	View: { open: (page) => page.locator(".gx-ch-menubar").getByRole("button", { name: "View" }).click(), first: "Multi-view", second: "Hide sidebar", last: "Channel details" },
	Window: { open: (page) => page.locator(".gx-ch-menubar").getByRole("button", { name: "Window" }).click(), first: "Copy link", second: "Open in new tab", last: "Open in new tab" },
	"Channel actions": { open: (page) => page.getByRole("button", { name: "Channel actions" }).click(), first: "Add to favorites", second: "Rename channel", last: "Leave channel" },
	"Message actions": {
		open: async (page) => {
			await page.getByText("Hello there", { exact: true }).hover();
			await page.getByRole("button", { name: "More actions" }).click();
		},
		first: "Copy text",
		second: "Copy link to message",
		last: "Delete message",
	},
};

for (const [name, menu] of Object.entries(menus)) {
	test(`${name} menu arrow, Home and End keys move between items and wrap`, async () => {
		await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			await routes(page);
			await menu.open(page);
			await page.getByRole("menuitem", { name: menu.first }).first().waitFor();
			await page.getByRole("menuitem", { name: menu.first }).first().focus();
			await page.keyboard.press("ArrowDown");
			expect(await active(page)).toContain(menu.second);
			await page.keyboard.press("ArrowUp");
			expect(await active(page)).toContain(menu.first);
			await page.keyboard.press("End");
			expect(await active(page)).toContain(menu.last);
			await page.keyboard.press("ArrowDown");
			expect(await active(page)).toContain(menu.first);
			await page.keyboard.press("ArrowUp");
			expect(await active(page)).toContain(menu.last);
			await page.keyboard.press("Home");
			expect(await active(page)).toContain(menu.first);
		});
	}, 60_000);
}

test("Enter activates the item reached by arrow keys", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await routes(page);
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "Edit" }).click();
		await page.getByRole("menuitem", { name: "New channel" }).focus();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowUp");
		await page.keyboard.press("Enter");
		await page.getByRole("textbox", { name: "Channel name" }).waitFor();
		expect(await page.getByRole("textbox", { name: "Channel name" }).count()).toBe(1);
	});
}, 60_000);
