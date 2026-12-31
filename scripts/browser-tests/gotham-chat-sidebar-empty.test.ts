import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("sidebar channel search shows an empty state and recovers", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const search = page.getByRole("textbox", { name: "Search channels" });
		await search.waitFor();
		const row = page.getByRole("button", { name: "General" }).first();
		await row.waitFor();
		expect(await page.getByText("No channels match", { exact: false }).count()).toBe(0);
		await search.fill("zzz");
		const empty = page.getByRole("status").filter({ hasText: 'No channels match "zzz"' });
		await empty.waitFor();
		expect(await page.locator(".gx-ch-row").count()).toBe(0);
		await search.fill("gen");
		await row.waitFor();
		expect(await empty.count()).toBe(0);
	});
}, 60_000);
