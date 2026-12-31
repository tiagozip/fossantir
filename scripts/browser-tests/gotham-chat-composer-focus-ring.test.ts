import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("the composer shows a focus ring that differs from its idle edge", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const box = page.getByRole("textbox", { name: "Message", exact: true });
		await box.waitFor();
		const shadow = () => box.evaluate((el) => getComputedStyle(el).boxShadow);
		await page.getByRole("textbox", { name: "Search channels" }).focus();
		const idle = await shadow();
		expect(idle).toBe("rgb(58, 63, 71) 0px 0px 0px 1px inset");
		await page.keyboard.press("Tab");
		await box.focus();
		const focused = await shadow();
		expect(focused).not.toBe(idle);
		expect(focused).toContain("rgb(138, 187, 255)");
		await page.getByRole("textbox", { name: "Search channels" }).focus();
		expect(await shadow()).toBe(idle);
	});
}, 180_000);
