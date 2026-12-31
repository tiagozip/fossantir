import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("retrying Search Chat keeps the query and returns keyboard focus to the input", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		const queries: string[] = [];
		const retryResponse = Promise.withResolvers<void>();
		await page.route("**/gotham/api/chat/search?*", async (route) => {
			queries.push(new URL(route.request().url()).searchParams.get("q") ?? "");
			if (queries.length === 1) return route.fulfill({ status: 503, json: {} });
			await retryResponse.promise;
			return route.fulfill({ json: { query: "general", channels: [{ id: "fixture-room", name: "General", kind: "channel" }], messages: [] } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.getByRole("menuitem", { name: "Multi-view", exact: true }).click();
		await page.locator(".gx-ch-view-menu-portal").waitFor({ state: "hidden" });
		const input = page.getByRole("textbox", { name: "Search Chat" });
		const results = page.getByRole("region", { name: "Chat search results" });
		await input.fill("general");
		const alert = results.getByRole("alert");
		await alert.waitFor();
		const retry = alert.getByRole("button", { name: "Try again", exact: true });
		expect(await retry.count()).toBe(1);
		try {
			await retry.press("Enter");
			await results.getByRole("status").filter({ hasText: "Searching Chat" }).waitFor();
			expect(await input.inputValue()).toBe("general");
			expect(await input.evaluate((element) => element === document.activeElement)).toBe(true);
		} finally {
			retryResponse.resolve();
		}
		await results.getByRole("button", { name: "General", exact: true }).waitFor();
		expect(queries).toEqual(["general", "general"]);
	});
});
