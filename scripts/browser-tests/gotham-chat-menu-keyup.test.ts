import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdAt: "2025-01-01T00:00:00Z" };
const message = { id: "m1", channel: channel.id, author: "states", pinned: true, text: "Hello there", createdAt: "2025-01-02T10:00:00Z", reactions: { "\u{1F44D}": ["other"] } };

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const routes = async (page: Page) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [message] } }));
	await page.route("**/gotham/assets/emoji.json", (route) => route.fulfill({ json: [["\u{1F600}", "grin", 0, "happy"]] }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.getByText("Hello there", { exact: true }).waitFor();
};

const openers: Record<string, (page: Page) => Promise<void>> = {
	Edit: (page) => page.locator(".gx-ch-menubar").getByRole("button", { name: "Edit" }).click(),
	View: (page) => page.locator(".gx-ch-menubar").getByRole("button", { name: "View" }).click(),
	Window: (page) => page.locator(".gx-ch-menubar").getByRole("button", { name: "Window" }).click(),
	"Channel actions": (page) => page.getByRole("button", { name: "Channel actions" }).click(),
	"More actions": async (page) => {
		await page.getByText("Hello there", { exact: true }).hover();
		await page.getByRole("button", { name: "More actions" }).click();
	},
};

for (const [name, open] of Object.entries(openers)) {
	test(`releasing a held key after Escape does not reopen the ${name} menu`, async () => {
		await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			await routes(page);
			await open(page);
			const item = page.locator(".bp6-popover .bp6-menu-item").first();
			await item.waitFor();
			await item.focus();
			await page.keyboard.down(" ");
			await page.keyboard.press("Escape");
			await page.locator(".bp6-popover .bp6-menu").waitFor({ state: "hidden" });
			await page.keyboard.up(" ");
			await page.waitForTimeout(300);
			expect(await page.locator(".bp6-popover .bp6-menu").count()).toBe(0);
		});
	}, 60_000);
}

const popovers: Record<string, { open: (page: Page) => Promise<void>; inner: string }> = {
	"pinned messages": { open: (page) => page.getByRole("button", { name: "Pinned messages" }).click(), inner: ".gx-ch-pins" },
	"emoji picker": { open: (page) => page.getByRole("button", { name: "Insert emoji" }).click(), inner: ".gx-emoji" },
	"add reaction picker": {
		open: async (page) => {
			await page.getByText("Hello there", { exact: true }).hover();
			await page.getByRole("button", { name: "Add reaction" }).first().click();
		},
		inner: ".gx-emoji",
	},
};

for (const [name, popover] of Object.entries(popovers)) {
	test(`releasing a held key after Escape does not reopen the ${name}`, async () => {
		await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			await routes(page);
			await popover.open(page);
			await page.locator(popover.inner).waitFor();
			const focusable = page.locator(`${popover.inner} button, ${popover.inner} input`).first();
			await focusable.focus();
			await page.keyboard.down(" ");
			await page.keyboard.press("Escape");
			await page.locator(popover.inner).waitFor({ state: "hidden" });
			await page.keyboard.up(" ");
			await page.waitForTimeout(300);
			expect(await page.locator(popover.inner).count()).toBe(0);
		});
	}, 60_000);
}

test("menu items still activate by keyboard and pointer", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await routes(page);
		const edit = page.locator(".gx-ch-menubar").getByRole("button", { name: "Edit" });
		await edit.focus();
		await edit.press("Enter");
		const byKey = page.getByRole("menuitem", { name: "New channel" });
		await byKey.waitFor();
		await byKey.press("Enter");
		await page.getByRole("textbox", { name: "Channel name" }).waitFor();
		await page.keyboard.press("Escape");
		await edit.click();
		const byPointer = page.getByRole("menuitem", { name: "New channel" });
		await byPointer.waitFor();
		await byPointer.click();
		await page.getByRole("textbox", { name: "Channel name" }).waitFor();
		expect(await page.getByRole("textbox", { name: "Channel name" }).count()).toBe(1);
	});
}, 60_000);
