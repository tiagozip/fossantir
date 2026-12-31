import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const routes = async (page: Page) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [] } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.locator(".gx-ch-row").first().waitFor();
};

const cases: Record<string, { open: (page: Page) => Promise<void>; trigger: () => { name: string } }> = {
	"rename from the Edit menu": {
		open: async (page) => {
			await page.locator(".gx-ch-menubar").getByRole("button", { name: "Edit" }).click();
			await page.getByRole("menuitem", { name: "Rename channel" }).click();
		},
		trigger: () => ({ name: "Edit" }),
	},
	"rename from the channel context menu": {
		open: async (page) => {
			await page.locator(".gx-ch-row").first().click({ button: "right" });
			await page.getByRole("menuitem", { name: "Rename channel" }).click();
		},
		trigger: () => ({ name: "General" }),
	},
	"topic from the channel context menu": {
		open: async (page) => {
			await page.locator(".gx-ch-row").first().click({ button: "right" });
			await page.getByRole("menuitem", { name: "Edit topic" }).click();
		},
		trigger: () => ({ name: "General" }),
	},
	"members from the channel context menu": {
		open: async (page) => {
			await page.locator(".gx-ch-row").first().click({ button: "right" });
			await page.getByRole("menuitem", { name: "Manage members" }).click();
		},
		trigger: () => ({ name: "General" }),
	},
};

for (const [name, c] of Object.entries(cases)) {
	test(`closing ${name} returns focus to its trigger`, async () => {
		await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			await routes(page);
			await c.open(page);
			const dialog = page.locator(".bp6-dialog");
			await dialog.waitFor();
			await dialog.getByRole("button", { name: "Cancel" }).click();
			await dialog.waitFor({ state: "hidden" });
			const trigger = page.getByRole("button", { name: c.trigger().name, exact: true }).first();
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
		});
	}, 60_000);
}

test("closing Rename channel with Escape also returns focus to its trigger", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await routes(page);
		await page.locator(".gx-ch-row").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Rename channel" }).click();
		const dialog = page.locator(".bp6-dialog");
		await dialog.waitFor();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		const trigger = page.getByRole("button", { name: "General", exact: true }).first();
		expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
	});
}, 60_000);
