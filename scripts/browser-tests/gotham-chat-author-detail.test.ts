import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("keeps unbroken message and quote authors inside their message", async () => {
	await withChatStatePage({ width: 320, height: 600 }, async (page) => {
		const displayName = "L".repeat(300);
		const sent = { channel: "fixture-room", createdAt: "2025-01-01T00:00:00Z" };
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [
			{ ...sent, id: "original", author: "long", text: "Original message" },
			{ ...sent, id: "quote", author: "states", text: "This quoted message has enough words to overflow its preview on a narrow phone screen.", replyTo: "original" },
			{ ...sent, id: "short-author", author: "long", text: "Another reply", replyTo: "quote" },
		] } }));
		await page.route("**/gotham/api/users/resolve", (route) => route.fulfill({ json: { data: { long: { id: "long", displayName } } } }));
		await page.goto("http://chat.test/workspace/gothamChatApp");
		const close = page.getByRole("button", { name: "Close panel", exact: true });
		if (await close.isVisible()) await close.click();
		await page.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
		await page.locator("#gx-msg-original .gx-ch-meta b").filter({ hasText: displayName }).waitFor();
		for (const width of [320, 480, 1280]) {
			await page.setViewportSize({ width, height: 600 });
			for (const selector of ["#gx-msg-original .gx-ch-meta b", "#gx-msg-quote .gx-ch-quote b"]) {
				const author = page.locator(selector);
				expect(await author.textContent()).toBe(displayName);
				expect(await author.evaluate((element) => {
					const message = element.closest(".gx-ch-msg");
					if (!message) throw new Error("Missing message");
					return { ellipsis: getComputedStyle(element).textOverflow, clipped: element.scrollWidth > element.clientWidth, contained: element.getBoundingClientRect().right <= message.getBoundingClientRect().right, messageOverflow: message.scrollWidth - message.clientWidth };
				})).toEqual({ ellipsis: "ellipsis", clipped: true, contained: true, messageOverflow: 0 });
			}
			expect(await page.locator("#gx-msg-original .gx-ch-meta > .gx-ch-muted").evaluate((time) => {
				const body = time.closest(".gx-ch-body");
				if (!body) throw new Error("Missing message body");
				return time.getBoundingClientRect().right <= body.getBoundingClientRect().right;
			})).toBe(true);
			expect(await page.locator("#gx-msg-quote .gx-ch-quote > .bp6-button-text > span, #gx-msg-quote .gx-ch-quote > span:not(.bp6-button-text)").last().textContent()).toBe("Original message");
		}
		await page.setViewportSize({ width: 320, height: 600 });
		await page.locator("#gx-msg-original").hover();
		await page.locator("#gx-msg-original").getByRole("button", { name: "Quote reply", exact: true }).click();
		const banner = page.locator(".gx-ch-replying");
		for (const width of [320, 480, 1280]) {
			await page.setViewportSize({ width, height: 600 });
			expect(await banner.locator("b").textContent()).toBe(displayName);
			expect(await banner.locator("b").evaluate((author) => {
				const label = author.parentElement;
				if (!label) throw new Error("Missing reply label");
				return { clipped: label.scrollWidth > label.clientWidth, ellipsis: getComputedStyle(label).textOverflow };
			})).toEqual({ clipped: true, ellipsis: "ellipsis" });
			expect(await banner.locator(".gx-ch-replying-text").textContent()).toBe("Original message");
			expect(await banner.evaluate((element) => {
				const composer = element.closest(".gx-ch-composer");
				const close = element.querySelector("button");
				if (!composer || !close) throw new Error("Missing reply banner");
				return { overflow: composer.scrollWidth - composer.clientWidth, closeInside: close.getBoundingClientRect().right <= composer.getBoundingClientRect().right };
			})).toEqual({ overflow: 0, closeInside: true });
		}
		await banner.getByRole("button", { name: "Cancel reply", exact: true }).click();
		expect(await banner.count()).toBe(0);

		await page.setViewportSize({ width: 320, height: 600 });
		const quote = page.locator("#gx-msg-short-author .gx-ch-quote");
		expect(await quote.locator("b").evaluate((author) => author.scrollWidth > author.clientWidth)).toBe(false);
		expect(await quote.getByText(/This quoted message/).evaluate((body) => body.scrollWidth > body.clientWidth)).toBe(true);
	});
});
