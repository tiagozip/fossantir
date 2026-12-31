import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("pinned messages do not report an empty room before its transcript loads", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		const release = Promise.withResolvers<void>();
		let fail = true;
		await page.route("**/gotham/api/v1/messages", async (route) => {
			await release.promise;
			if (fail) return route.fulfill({ status: 503, json: {} });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByRole("status", { name: "Loading messages" }).waitFor();
		await page.getByRole("button", { name: "Pinned messages", exact: true }).click();
		const pins = page.locator(".gx-ch-pins");
		await pins.waitFor();
		const empty = pins.getByText("Nothing is pinned in this channel.", { exact: true });
		try {
			expect(await empty.count()).toBe(0);
			expect(await pins.getByRole("status", { name: "Loading pinned messages" }).isVisible()).toBe(true);
		} finally {
			release.resolve();
		}
		const error = pins.getByText("Could not load pinned messages.", { exact: true });
		await error.waitFor();
		expect(await empty.count()).toBe(0);
		fail = false;
		await page.keyboard.press("Escape");
		await pins.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Try again", exact: true }).click();
		await page.getByRole("status", { name: "Loading messages" }).waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Pinned messages", exact: true }).click();
		await empty.waitFor();
		expect(await empty.isVisible()).toBe(true);
		expect(await error.count()).toBe(0);
	});
}, 60_000);
