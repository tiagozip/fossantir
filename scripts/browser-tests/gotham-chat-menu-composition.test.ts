import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

for (const menu of ["View", "Channel actions", "Message actions"]) {
	test(`${menu} keeps its open state during composing Escape`, async () => {
		await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			if (menu === "Message actions") {
				await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [{ id: "m1", channel: "fixture-room", author: "states", text: "Menu fixture", createdAt: "2025-01-02T10:00:00Z" }] } }));
			}
			await page.goto("http://localhost:8930/workspace/gothamChatApp");
			const trigger = menu === "View" ? page.locator(".gx-ch-menubar").getByRole("button", { name: menu, exact: true }) : page.getByRole("button", { name: menu === "Message actions" ? "More actions" : menu, exact: true });
			if (menu === "Message actions") await page.locator(".gx-ch-msg").first().hover();
			await trigger.click();
			const popup = page.locator(menu === "View" ? ".gx-ch-view-menu-portal .bp6-menu" : menu === "Message actions" ? ".gx-ch-message-menu-portal .bp6-menu" : ".gx-ch-channel-menu-portal .bp6-menu");
			await popup.waitFor();
			const first = popup.getByRole("menuitem").first();
			await first.focus();
			for (const legacy of [false, true]) {
				await first.evaluate((element, legacy) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: legacy ? 229 : 27, isComposing: !legacy, bubbles: true, cancelable: true })), legacy);
				await page.waitForTimeout(350);
				expect(await popup.isVisible()).toBe(true);
				expect(await first.evaluate((element) => element === document.activeElement)).toBe(true);
			}
			await first.press("Escape");
			await popup.waitFor({ state: "hidden" });
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
		});
	}, 60_000);
}
