import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

for (const legacy of [false, true]) {
	test(`emoji search retains the picker when ${legacy ? "legacy" : "native"} composing Escape dismisses a candidate`, async () => {
		await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			await page.route("**/gotham/assets/emoji.json", (route) => route.fulfill({ json: [["😀", "face", 0, "happy"]] }));
			await page.goto("http://localhost:8930/workspace/gothamChatApp");
			await page.getByRole("textbox", { name: "Message", exact: true }).fill("Retain this draft");
			await page.getByRole("button", { name: "Insert emoji", exact: true }).click();
			const picker = page.getByRole("dialog", { name: "Emoji picker", exact: true });
			const search = picker.getByRole("textbox", { name: "Search emoji", exact: true });
			await search.fill("fa");
			await picker.getByRole("button", { name: "face", exact: true }).waitFor();
			await search.evaluate((element, legacy) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: legacy ? 229 : 27, isComposing: !legacy, bubbles: true, cancelable: true })), legacy);
			await page.waitForTimeout(400);
			expect(await picker.count()).toBe(1);
			expect(await search.inputValue()).toBe("fa");
			await search.press("Escape");
			await picker.waitFor({ state: "hidden" });
			expect(await page.getByRole("textbox", { name: "Message", exact: true }).inputValue()).toBe("Retain this draft");
		});
	}, 60_000);
}
