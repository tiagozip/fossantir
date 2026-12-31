import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };
const message = { id: "m1", channel: "fixture-room", author: "states", text: "hello there", createdAt: "2025-01-02T00:00:00Z" };

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const routes = async (page: Page) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [message] } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.getByText("hello there").waitFor();
};

const focused = (page: Page) => page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
const focusLands = async (page: Page, text: string) => {
	await page.waitForFunction((want) => document.activeElement?.textContent?.trim() === want, text, { timeout: 3000 }).catch(() => undefined);
	expect(await focused(page)).toBe(text);
};

const popovers: Record<string, { open: (page: Page) => Promise<void>; first: string }> = {
	"the Edit menu": { open: async (page) => { await page.locator(".gx-ch-menubar").getByRole("button", { name: "Edit" }).focus(); await page.keyboard.press("Enter"); }, first: "New channel" },
	"the View menu": { open: async (page) => { await page.locator(".gx-ch-menubar").getByRole("button", { name: "View" }).focus(); await page.keyboard.press("Enter"); }, first: "Multi-view" },
	"the Window menu": { open: async (page) => { await page.locator(".gx-ch-menubar").getByRole("button", { name: "Window" }).focus(); await page.keyboard.press("Enter"); }, first: "Copy link" },
	"Channel actions": { open: async (page) => { await page.getByRole("button", { name: "Channel actions" }).first().focus(); await page.keyboard.press("Enter"); }, first: "Add to favorites" },
	"message More actions": { open: async (page) => { await page.getByText("hello there").hover(); await page.getByRole("button", { name: "More actions" }).first().focus(); await page.keyboard.press("Enter"); }, first: "Copy text" },
	"the channel context menu": { open: (page) => page.locator(".gx-ch-row").first().click({ button: "right" }), first: "Add to favorites" },
	"the message context menu": { open: (page) => page.getByText("hello there").click({ button: "right" }), first: "Copy text" },
};

for (const [name, popover] of Object.entries(popovers)) {
	test(`opening ${name} puts focus on its first item`, async () => {
		await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			await routes(page);
			await popover.open(page);
			await page.getByRole("menuitem", { name: popover.first }).first().waitFor();
			await focusLands(page, popover.first);
		});
	}, 60_000);
}

test("ArrowDown moves to the second item straight after opening a menu", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await routes(page);
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "Edit" }).focus();
		await page.keyboard.press("Enter");
		await focusLands(page, "New channel");
		await page.keyboard.press("ArrowDown");
		await focusLands(page, "New direct message");
	});
}, 60_000);
