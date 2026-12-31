import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("Share keeps its optional message when Escape dismisses an IME candidate", () =>
	withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.route("**/gotham/api/v1/decks/*", (route) => route.fulfill({ json: { id: "deck", title: "Investigation" } }));
		await page.goto("http://localhost:8931/workspace/gothamChatApp");
		await page.getByRole("region", { name: "Messages", exact: true }).evaluate((element) => {
			const dataTransfer = new DataTransfer();
			dataTransfer.setData("text/uri-list", `${location.origin}/workspace/slidesHomeApp?deck=deck`);
			element.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
		});
		const dialog = page.getByRole("dialog", { name: "Share 1 slide deck" });
		const field = dialog.getByRole("textbox", { name: "Message (Optional)" });
		await field.fill("Draft under composition");
		for (const legacy of [false, true]) {
			await field.evaluate((element, legacy) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: legacy ? 229 : 27, isComposing: !legacy, bubbles: true, cancelable: true })), legacy);
			expect(await dialog.count()).toBe(1);
			expect(await field.inputValue()).toBe("Draft under composition");
		}
		await field.press("Escape");
		await dialog.waitFor({ state: "detached" });
		expect(await dialog.count()).toBe(0);
	}));
