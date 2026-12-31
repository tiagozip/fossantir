import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("gives image-only message previews an accessible name", async () => {
	await withChatStatePage({ width: 640, height: 600 }, async (page) => {
		const direct = "https://example.com/direct.png";
		const unfurled = "https://example.com/photo-page";
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [{ id: "images", channel: "fixture-room", author: "states", createdAt: "2025-01-01T00:00:00Z", text: `${direct} ${unfurled}` }] } }));
		await page.route("**/gotham/api/unfurl**", (route) => route.fulfill({ json: { data: { url: unfurled, image: "https://example.com/unfurled.png" } } }));
		await page.route("https://example.com/*.png", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"></svg>' }));
		await page.goto("http://chat.test/workspace/gothamChatApp");
		const directLink = page.getByRole("link", { name: `Open image from ${direct}`, exact: true });
		const unfurledLink = page.getByRole("link", { name: `Open image from ${unfurled}`, exact: true });
		await directLink.waitFor();
		await unfurledLink.waitFor();
		expect(await directLink.getAttribute("href")).toBe(direct);
		expect(await directLink.getAttribute("target")).toBe("_blank");
		expect(await directLink.locator("img").getAttribute("src")).toBe(direct);
		expect(await directLink.locator("img").getAttribute("alt")).toBe("");
		expect(await unfurledLink.getAttribute("href")).toBe(unfurled);
		expect(await unfurledLink.locator("img").getAttribute("src")).toBe("https://example.com/unfurled.png");
		expect(await unfurledLink.locator("img").getAttribute("alt")).toBe("");
		expect(await page.locator("#gx-msg-images a.gx-ch-image").count()).toBe(2);
	});
});
