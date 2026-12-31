import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("sidebar and right panel toggles keep focus after unmount", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const collapse = page.getByRole("button", { name: "Collapse sidebar" });
		await collapse.waitFor();
		await collapse.focus();
		await collapse.press("Enter");
		const expand = page.getByRole("button", { name: "Expand sidebar" });
		await expand.waitFor();
		expect(await expand.evaluate((el) => el === document.activeElement)).toBe(true);
		await expand.press("Enter");
		expect(await collapse.evaluate((el) => el === document.activeElement)).toBe(true);
		const close = page.getByRole("button", { name: "Close panel" });
		await close.focus();
		await close.press("Enter");
		const files = page.getByRole("button", { name: "Shared files" });
		expect(await files.evaluate((el) => el === document.activeElement)).toBe(true);
		await files.press("Enter");
		await close.waitFor();
		const members = page.getByRole("button", { name: "Members", exact: true });
		await members.press("Enter");
		await close.press("Enter");
		expect(await members.evaluate((el) => el === document.activeElement)).toBe(true);
	});
}, 60_000);
