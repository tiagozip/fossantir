import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("matches compact Shared Files card line-heights and secondary metadata scale", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.route("**/gotham/api/v1/messages", (route) =>
			route.fulfill({
				json: {
					data: [
						{
							id: "note",
							channel: "fixture-room",
							author: "states",
							text: "Can someone please take a look at this and import it later?",
							createdAt: "2025-06-01T10:00:00Z",
							files: [{ id: "file", name: "Checkpoint Locations.csv", type: "text/csv", size: 704 }],
						},
					],
				},
			}),
		);
		await page.goto("http://chat.test/workspace/gothamChatApp?channel=fixture-room");
		const card = page.locator(".gx-ch-file").first();
		await card.waitFor();
		const subtitle = page.locator(".gx-ch-panel-head .gx-ch-muted");
		expect(await subtitle.evaluate((element) => {
			const style = getComputedStyle(element);
			return { fontSize: style.fontSize, lineHeight: style.lineHeight, marginTop: style.marginTop };
		})).toEqual({ fontSize: "10px", lineHeight: "13px", marginTop: "2px" });
		expect(await subtitle.textContent()).toBe("General");
		const metrics = await card.evaluate((el) => {
			const link = el.querySelector<HTMLElement>(".gx-ch-card-body a");
			const muted = el.querySelector<HTMLElement>(".gx-ch-muted");
			if (!link || !muted) throw new Error("Missing Shared Files card text");
			const box = el.getBoundingClientRect();
			return {
				top: box.top,
				bottom: box.bottom,
				height: box.height,
				linkFontSize: getComputedStyle(link).fontSize,
				linkLineHeight: getComputedStyle(link).lineHeight,
				mutedFontSize: getComputedStyle(muted).fontSize,
				mutedLineHeight: getComputedStyle(muted).lineHeight,
			};
		});
		expect(metrics).toEqual({
			top: 127,
			bottom: 168,
			height: 41,
			linkFontSize: "11px",
			linkLineHeight: "12px",
			mutedFontSize: "10px",
			mutedLineHeight: "11px",
		});
		await page.getByRole("button", { name: "Members", exact: true }).click();
		const detailsMuted = page.locator(".gx-ch-panel-list:not(.gx-ch-files-list) .gx-ch-muted").first();
		await detailsMuted.waitFor();
		expect(await subtitle.evaluate((element) => getComputedStyle(element).fontSize)).toBe("12px");
		expect(await detailsMuted.evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px");
	});
}, 60_000);
