import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("keeps the unavailable artifact preview tile distinct in forced colors", async () => {
	await withChatStatePage({ width: 1662, height: 1080 }, async (page) => {
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [{
			id: "deck-message",
			channel: "fixture-room",
			author: "states",
			text: "http://chat.test/workspace/slidesHomeApp?deck=example",
			createdAt: "2025-06-01T10:00:00Z",
		}] } }));
		await page.route("**/gotham/api/v1/decks/example", (route) => route.fulfill({ json: { id: "example", title: "Field report", slides: [] } }));
		await page.goto("http://chat.test/workspace/gothamChatApp?appearance=europa");
		const tile = page.locator(".gx-ch-artifact-preview");
		await tile.waitFor();
		const measure = () => tile.evaluate((element) => {
			const style = getComputedStyle(element);
			const card = element.closest(".gx-ch-artifact");
			if (!card) throw new Error("Missing artifact card");
			return { borderWidth: style.borderLeftWidth, borderStyle: style.borderLeftStyle, fill: style.backgroundColor, parentFill: getComputedStyle(card).backgroundColor };
		});
		const normal = await measure();
		expect(normal).toMatchObject({ borderWidth: "0px", borderStyle: "none", fill: "rgb(36, 40, 48)", parentFill: "rgb(16, 17, 22)" });
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			expect(await measure()).toMatchObject({ borderWidth: "1px", borderStyle: "solid" });
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect(await measure()).toEqual(normal);
	});
}, 60_000);
