import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

for (const reduced of [false, true]) {
	test(`Jump to latest uses ${reduced ? "instant" : "smooth"} scrolling`, () =>
		withChatStatePage({ width: 1280, height: 500 }, async (page) => {
			await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
			await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: Array.from({ length: 40 }, (_, index) => ({ id: `m${index}`, channel: "fixture-room", author: "states", text: `Message ${index}`, createdAt: new Date(Date.UTC(2025, 0, 1, 0, index)).toISOString() })) } }));
			await page.goto("http://localhost:8931/workspace/gothamChatApp");
			const stream = page.locator(".gx-ch-stream");
			await page.getByText("Message 39", { exact: true }).waitFor();
			await stream.evaluate((el) => {
				el.scrollTop = 0;
				el.dispatchEvent(new Event("scroll"));
				const original = el.scrollTo.bind(el);
				el.scrollTo = ((options: ScrollToOptions) => {
					el.setAttribute("data-last-scroll", options.behavior ?? "default");
					original(options);
				}) as typeof el.scrollTo;
			});
			await page.getByRole("button", { name: "Jump to latest", exact: true }).click();
			expect(await stream.getAttribute("data-last-scroll")).toBe(reduced ? "instant" : "smooth");
		}));
}
