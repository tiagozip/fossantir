import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("a failed initial channel retry returns keyboard focus without stealing a newer focus", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		let pending: ReturnType<typeof Promise.withResolvers<void>> | undefined;
		let succeed = false;
		await page.route("**/gotham/api/v1/channels", async (route) => {
			if (pending) await pending.promise;
			return route.fulfill(succeed ? { json: { data: [{ id: "room", name: "General", kind: "channel" }] } } : { status: 503, json: {} });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const error = page.getByRole("alert").filter({ hasText: "Chat failed to load" });
		await error.waitFor();
		const retry = error.getByRole("button", { name: "Try again", exact: true });
		pending = Promise.withResolvers<void>();
		await retry.focus();
		await page.keyboard.press("Enter");
		await retry.waitFor({ state: "hidden" });
		pending.resolve();
		await retry.waitFor();
		expect(await retry.evaluate((el) => el === document.activeElement)).toBe(true);
		pending = Promise.withResolvers<void>();
		await retry.press("Enter");
		await retry.waitFor({ state: "hidden" });
		const shell = page.getByRole("button", { name: "File", exact: true });
		await shell.focus();
		pending.resolve();
		await retry.waitFor();
		expect(await shell.evaluate((el) => el === document.activeElement)).toBe(true);
		succeed = true;
		await retry.click();
		await page.getByRole("button", { name: "General", exact: true }).waitFor();
		expect(await error.count()).toBe(0);
	});
}, 60_000);
