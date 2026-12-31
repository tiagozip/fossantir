import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const nameless = () =>
	[...document.querySelectorAll("input:not([type=hidden]):not([type=file]), textarea, select")]
		.filter((node) => {
			const field = node as HTMLInputElement;
			return !(field.labels?.length || field.getAttribute("aria-label") || field.getAttribute("aria-labelledby"));
		})
		.map((node) => node.getAttribute("placeholder") ?? node.tagName);

test("every chat field in the sidebar creation states has an accessible name", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByRole("button", { name: "General" }).first().waitFor();
		expect(await page.evaluate(nameless)).toEqual([]);
		await page.getByRole("button", { name: "New channel" }).first().click();
		const field = page.getByRole("textbox", { name: "New channel name", exact: true });
		await field.waitFor();
		expect(await field.getAttribute("placeholder")).toBe("Channel name");
		expect(await page.evaluate(nameless)).toEqual([]);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "New direct message" }).first().click();
		await page.waitForTimeout(300);
		expect(await page.evaluate(nameless)).toEqual([]);
	});
}, 180_000);
