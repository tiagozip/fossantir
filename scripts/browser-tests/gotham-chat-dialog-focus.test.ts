import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };
const message = { id: "m1", channel: channel.id, author: "states", text: "Hello there", createdAt: "2025-01-02T10:00:00Z" };

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const routes = async (page: Page) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [message] } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.getByText("Hello there", { exact: true }).waitFor();
};

const focused = (page: Page) =>
	page.evaluate(() => {
		const active = document.activeElement;
		return { label: active?.getAttribute("aria-label") ?? active?.textContent?.trim() ?? "", inDialog: Boolean(active?.closest(".bp6-dialog, .bp6-alert")), trap: Boolean(active?.classList.contains("bp6-overlay-start-focus-trap")) };
	});

test("Manage members focuses its people field instead of the overlay trap", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await routes(page);
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View" }).click();
		await page.getByRole("menuitem", { name: "Channel details" }).click();
		await page.getByRole("button", { name: "Manage members" }).click();
		await page.getByRole("dialog", { name: "Manage members" }).waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Add people or groups");
		const state = await focused(page);
		expect(state.inDialog).toBe(true);
		expect(state.trap).toBe(false);
		await page.getByRole("dialog", { name: "Manage members" }).getByRole("button", { name: "Cancel" }).click();
		await page.getByRole("dialog", { name: "Manage members" }).waitFor({ state: "hidden" });
	});
}, 60_000);

test("delete confirmations focus the safe Cancel button, not the destructive one", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await routes(page);
		await page.getByText("Hello there", { exact: true }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete message" }).click();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Cancel");
		expect((await focused(page)).inDialog).toBe(true);
		await page.keyboard.press("Enter");
		await page.locator(".bp6-alert").waitFor({ state: "hidden" });
		expect(await page.getByText("Hello there", { exact: true }).count()).toBe(1);
		await page.locator(".gx-ch-row").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete channel" }).click();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Cancel");
		const state = await focused(page);
		expect(state.inDialog).toBe(true);
		expect(state.trap).toBe(false);
		await page.keyboard.press("Enter");
		await page.locator(".bp6-alert").waitFor({ state: "hidden" });
		expect(await page.locator(".gx-ch-row").count()).toBe(1);
	});
}, 60_000);
