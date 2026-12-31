import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("contains audio and video filenames without losing the download name or size", async () => {
	await withChatStatePage({ width: 320, height: 667 }, async (page) => {
		const basename = "LongMediaName".repeat(24);
		const files = [
			{ id: "video", name: `${basename}.mp4`, type: "video/mp4", size: 42 },
			{ id: "audio", name: `${basename}.mp3`, type: "audio/mpeg", size: 42 },
		];
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [
			{ id: "note", channel: "fixture-room", author: "states", text: "Media", createdAt: "2025-01-01T10:00:00Z", files },
		] } }));
		await page.goto("http://chat.test/workspace/gothamChatApp?channel=fixture-room");
		const captions = page.locator(".gx-ch-media figcaption");
		await captions.last().waitFor();
		for (const width of [320, 480, 1280]) {
			await page.setViewportSize({ width, height: 667 });
			expect(await page.locator(".gx-ch-stream").evaluate((stream) => stream.scrollWidth - stream.clientWidth)).toBe(0);
			for (const [index, file] of files.entries()) {
				const caption = captions.nth(index);
				const link = caption.getByRole("link", { name: file.name, exact: true });
				const size = caption.getByText("42 B", { exact: true });
				expect(await link.getAttribute("download")).toBe(file.name);
				expect(await link.getAttribute("href")).toBe(`/gotham/api/chat/files/${file.id}`);
				expect(await size.isVisible()).toBe(true);
				expect(await link.evaluate((element) => {
					const row = element.closest("figcaption");
					const sizeBox = row?.querySelector("span")?.getBoundingClientRect();
					if (!row || !sizeBox) throw new Error("Missing media caption");
					return {
						overflow: row.scrollWidth - row.clientWidth,
						clipped: element.scrollWidth > element.clientWidth,
						ellipsis: getComputedStyle(element).textOverflow,
						sizeInside: sizeBox.right <= row.getBoundingClientRect().right + 0.5,
					};
				})).toEqual({ overflow: 0, clipped: true, ellipsis: "ellipsis", sizeInside: true });
			}
		}
	});
});
