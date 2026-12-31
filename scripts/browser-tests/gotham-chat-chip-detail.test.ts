import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("keeps a long pending attachment name inside the composer", async () => {
	await withChatStatePage({ width: 320, height: 600 }, async (page) => {
		const filename = `${"LongAttachmentName".repeat(24)}.csv`;
		await page.addInitScript((name) => {
			localStorage.setItem("gotham.chat.draft-meta.fixture-room", JSON.stringify({ files: [{ id: "attachment", name, type: "text/csv", size: 42 }], mentions: [] }));
		}, filename);
		await page.goto("http://chat.test/workspace/gothamChatApp");
		const close = page.getByRole("button", { name: "Close panel", exact: true });
		if (await close.isVisible()) await close.click();
		await page.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
		const chip = page.locator(".gx-ch-chip");
		await chip.waitFor();
		for (const width of [320, 480, 1280]) {
			await page.setViewportSize({ width, height: 600 });
			expect(await chip.evaluate((element) => {
				const composer = element.closest(".gx-ch-composer");
				if (!composer) throw new Error("Missing composer");
				return { inside: element.getBoundingClientRect().right <= composer.getBoundingClientRect().right, overflow: composer.scrollWidth - composer.clientWidth };
			})).toEqual({ inside: true, overflow: 0 });
			expect(await chip.locator(".gx-ch-chip-label").getAttribute("title")).toBe(filename);
			expect(await chip.locator(".gx-ch-chip-label").textContent()).toBe(filename);
			expect(await chip.locator(".gx-ch-chip-label").evaluate((label) => ({ clipped: label.scrollWidth > label.clientWidth, ellipsis: getComputedStyle(label).textOverflow }))).toEqual({ clipped: true, ellipsis: "ellipsis" });
			expect(await chip.getByRole("button", { name: `Remove ${filename}`, exact: true }).isVisible()).toBe(true);
		}
		await chip.getByRole("button", { name: `Remove ${filename}`, exact: true }).click();
		expect(await chip.count()).toBe(0);
	});
});
