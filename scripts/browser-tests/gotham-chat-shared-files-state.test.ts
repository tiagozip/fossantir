import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("Shared Files distinguishes pending messages from a loaded room with only a person mention", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		const release = Promise.withResolvers<void>();
		await page.route("**/gotham/api/v1/messages", async (route) => {
			await release.promise;
			await route.fulfill({ json: { data: [{ id: "message", channel: "fixture-room", author: "states", text: "Hello @Alex", mentions: [{ type: "user", pk: "alex", title: "Alex" }], createdAt: "2025-01-01T10:00:00Z" }] } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const pane = page.locator(".gx-ch-files-list");
		const empty = pane.getByText("No files shared yet.", { exact: true });
		try {
			await page.getByRole("status", { name: "Loading messages" }).waitFor();
			await pane.waitFor();
			expect(await empty.count()).toBe(0);
		} finally {
			release.resolve();
		}
		await page.locator("#gx-msg-message").waitFor();
		await empty.waitFor({ timeout: 5000 });
		expect(await empty.isVisible()).toBe(true);
	});
});
