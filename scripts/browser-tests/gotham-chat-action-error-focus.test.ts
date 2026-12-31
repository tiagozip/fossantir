import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const origin = "http://localhost:8930";

test("dismissing a channel action failure returns keyboard focus to Channel actions", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.route("**/gotham/api/users/me/prefs", (route) => {
			if (route.request().method() === "GET") return route.fulfill({ json: { muted: [] } });
			return route.fulfill({ status: 503, json: {} });
		});
		await page.goto(`${origin}/workspace/gothamChatApp`);
		const actions = page.getByRole("button", { name: "Channel actions", exact: true });
		await actions.waitFor();
		await actions.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Mute channel", exact: true }).click();
		const alert = page.getByRole("alert").filter({ hasText: "Could not update channel notifications." });
		await alert.waitFor();
		const retry = alert.getByRole("button", { name: "Try again", exact: true });
		await retry.focus();
		await page.keyboard.press("Enter");
		await alert.waitFor();
		expect(await actions.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.getByRole("main").getByRole("button", { name: "View", exact: true }).click();
		await page.getByRole("menuitem", { name: "Multi-view", exact: true }).click();
		const dismiss = alert.getByRole("button", { name: "Dismiss notification error", exact: true });
		await dismiss.focus();
		await page.keyboard.press("Enter");
		await alert.waitFor({ state: "hidden" });
		const search = page.getByRole("textbox", { name: "Search channels", exact: true });
		expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
	});
}, 60_000);
