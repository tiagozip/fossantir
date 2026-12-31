import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("failed favorite updates have a direct retry control without changing the channel", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		const writes: unknown[] = [];
		await page.route("**/gotham/api/users/me/prefs", (route) => {
			if (route.request().method() === "GET") return route.fulfill({ json: { channelFavorites: [] } });
			const patch = route.request().postDataJSON();
			if (!patch.channelFavorites) return route.fulfill({ json: {} });
			writes.push(patch);
			if (writes.length === 1) return route.fulfill({ status: 503, json: {} });
			return route.fulfill({ json: { channelFavorites: ["fixture-room"] } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const room = page.getByRole("button", { name: "General", exact: true }).first();
		await room.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to favorites" }).click();
		const alert = page.locator(".gx-ch-side").getByRole("alert");
		await alert.waitFor();
		const retry = alert.getByRole("button", { name: "Try again", exact: true });
		expect(await retry.count()).toBe(1);
		await retry.focus();
		await retry.press("Enter");
		await alert.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Favorites", exact: true }).waitFor();
		expect(writes).toHaveLength(2);
		expect(writes[1]).toMatchObject({ channelFavorites: ["fixture-room"] });
	});
}, 60_000);
