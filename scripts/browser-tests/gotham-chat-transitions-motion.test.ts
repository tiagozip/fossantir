import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("disables component CSS transitions under reduced motion and restores them in normal motion", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [
			{ id: "m1", channel: "fixture-room", author: "states", text: "Hello", createdAt: "2025-01-01T10:00:00Z", reactions: { "👍": ["states"] } },
		] } }));
		await page.route("**/gotham/assets/emoji.json", (route) => route.fulfill({ json: [["😀", "face", 0, "happy"], ["🐻", "bear", 3, "animal"]] }));
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto("http://chat.test/workspace/gothamChatApp?channel=fixture-room");
		await page.locator(".gx-ch-reaction").first().waitFor();
		await page.getByRole("button", { name: "Insert emoji" }).click();
		await page.locator(".gx-emoji-tab").first().waitFor();
		const read = () => page.evaluate(() => {
			const pick = (selector: string) => {
				const el = document.querySelector(selector);
				if (!el) throw new Error(`Missing ${selector}`);
				const cs = getComputedStyle(el);
				return { property: cs.transitionProperty, duration: cs.transitionDuration };
			};
			return {
				actions: pick(".gx-ch-actions"),
				reaction: pick(".gx-ch-reaction"),
				emojiTab: pick(".gx-emoji-tab"),
			};
		});
		expect(await read()).toEqual({
			actions: { property: "none", duration: "0s" },
			reaction: { property: "none", duration: "0s" },
			emojiTab: { property: "none", duration: "0s" },
		});
		for (const selector of [".gx-ch-msg", ".gx-ch-reaction", ".gx-emoji-tab"]) {
			await page.locator(selector).first().hover({ force: true });
			expect(await read()).toEqual({
				actions: { property: "none", duration: "0s" },
				reaction: { property: "none", duration: "0s" },
				emojiTab: { property: "none", duration: "0s" },
			});
			await page.mouse.move(0, 0);
			expect(await page.evaluate(() =>
				[...document.querySelectorAll(".gx-ch-actions, .gx-ch-reaction, .gx-emoji-tab")].flatMap((el) => el.getAnimations()).length,
			)).toBe(0);
		}
		await page.emulateMedia({ reducedMotion: "no-preference" });
		const normal = await read();
		expect(normal.actions.duration).toBe("0.1s");
		expect(normal.reaction.duration).toBe("0.1s, 0.1s");
		expect(normal.emojiTab.duration).toBe("0.1s, 0.1s");
	});
});
