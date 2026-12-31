import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

for (const reduced of [false, true]) {
	test(`message jump uses ${reduced ? "instant" : "smooth"} scrolling with reduced motion ${reduced ? "enabled" : "disabled"}`, () =>
		withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
			await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [
				{ id: "target", channel: "fixture-room", author: "states", text: "Pinned target", pinned: true, createdAt: "2025-01-01T00:00:00Z" },
			] } }));
			await page.addInitScript(() => {
				const original = Element.prototype.scrollIntoView;
				Element.prototype.scrollIntoView = function (options) {
					if (this.id === "gx-msg-target") document.body.dataset.jumpScroll = typeof options === "object" ? options.behavior : "default";
					original.call(this, options);
				};
			});
			await page.goto("http://localhost:8931/workspace/gothamChatApp");
			await page.getByText("Pinned target", { exact: true }).waitFor();
			await page.getByRole("button", { name: "Pinned messages", exact: true }).click();
			await page.locator(".gx-ch-pin").first().click();
			await page.waitForFunction(() => Boolean(document.body.dataset.jumpScroll));
			expect(await page.locator("body").getAttribute("data-jump-scroll")).toBe(reduced ? "instant" : "smooth");
		}));
}
