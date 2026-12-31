import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("hides empty grouped metadata while keeping edited and pinned annotations visible", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [
			{ id: "first", channel: "fixture-room", author: "states", text: "First report", createdAt: "2025-06-01T10:00:00Z" },
			{ id: "second", channel: "fixture-room", author: "states", text: "Second report", createdAt: "2025-06-01T10:01:00Z" },
			{ id: "edited", channel: "fixture-room", author: "states", text: "Corrected report", createdAt: "2025-06-01T10:02:00Z", editedAt: "2025-06-01T10:03:00Z" },
			{ id: "pinned", channel: "fixture-room", author: "states", text: "Pinned report", createdAt: "2025-06-01T10:04:00Z", pinned: true },
		] } }));
		await page.goto("http://chat.test/workspace/gothamChatApp?channel=fixture-room");
		const second = page.locator("#gx-msg-second");
		await second.waitFor();
		expect(await second.getAttribute("class")).toContain("gx-ch-grouped");
		expect(await second.locator(".gx-ch-meta").evaluate((element) => ({ hidden: element.hasAttribute("hidden"), display: getComputedStyle(element).display, height: element.getBoundingClientRect().height }))).toEqual({ hidden: true, display: "none", height: 0 });
		expect(await page.locator("#gx-msg-first .gx-ch-meta").isVisible()).toBe(true);
		expect(await page.locator("#gx-msg-edited .gx-ch-edited").isVisible()).toBe(true);
		expect(await page.locator("#gx-msg-pinned .gx-ch-pin-tag").isVisible()).toBe(true);
		const textOffset = () => second.evaluate((element) => {
			const body = element.querySelector(".gx-ch-text");
			if (!body) throw new Error("Missing grouped body");
			return body.getBoundingClientRect().top - element.getBoundingClientRect().top;
		});
		expect(await textOffset()).toBe(1);
		await page.evaluate(() => document.querySelector(".gx-ch")?.classList.add("gx-ch-europa"));
		expect(await textOffset()).toBe(1);
		expect(await second.locator(".gx-ch-meta").evaluate((element) => getComputedStyle(element).display)).toBe("none");
	});
}, 60_000);
