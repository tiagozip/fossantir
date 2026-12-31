import { expect, test } from "bun:test";
import { withChatStatePage } from "../../scripts/browser-tests/gotham-chat-state-fixture";

test("three desktop rooms use the pictured full-height left and stacked right panes", async () => {
	await withChatStatePage({ width: 1604, height: 822 }, async (page) => {
		const rooms = ["General", "Facilities", "Logistics", "Planning"].map((name) => ({ id: name.toLowerCase(), name, kind: "channel" }));
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: rooms } }));
		await page.goto("http://chat.test/workspace/gothamChatApp");
		await page.locator(".gx-ch-row").first().waitFor();
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
		await page.locator(".bp6-popover-content").waitFor({ state: "hidden" });
		const measure = () => page.locator(".gx-ch-multi-room").evaluateAll((elements) => elements.map((element) => {
			const box = element.getBoundingClientRect();
			return { x: box.x, y: box.y, width: box.width, height: box.height, bottom: box.bottom };
		}));
		const [left, top, bottom] = await measure();
		expect(Math.round(left.x * 0.75)).toBe(196);
		expect(Math.round(top.x * 0.75)).toBe(612);
		expect(top.x).toBe(bottom.x);
		expect(left.y).toBe(top.y);
		expect(Math.round(bottom.y * 0.75)).toBe(337);
		expect(bottom.bottom).toBe(left.bottom);
		expect(top.bottom).toBe(bottom.y);
		await page.getByRole("button", { name: "Remove Logistics from multi-view" }).click();
		const two = await measure();
		expect(two).toHaveLength(2);
		expect(two[0].y).toBe(two[1].y);
		expect(two[0].height).toBe(two[1].height);
		await page.locator(".gx-ch-row").filter({ hasText: "Logistics" }).click();
		await page.locator(".gx-ch-row").filter({ hasText: "Planning" }).click();
		const four = await measure();
		expect(four).toHaveLength(4);
		expect(four.every((room) => room.y === four[0].y && room.height === four[0].height)).toBe(true);
		await page.getByRole("button", { name: "Remove Planning from multi-view" }).click();
		await page.setViewportSize({ width: 600, height: 500 });
		const compact = await measure();
		expect(compact.every((room) => room.y === compact[0].y && room.height === compact[0].height)).toBe(true);
		const strip = await page.locator(".gx-ch-multi-columns").evaluate((element) => ({ width: element.clientWidth, scroll: element.scrollWidth }));
		expect(strip.scroll).toBeGreaterThan(strip.width);
		await page.setViewportSize({ width: 240, height: 400 });
		const narrow = await page.evaluate(() => {
			const main = document.querySelector(".gx-ch-main");
			const exit = document.querySelector(".gx-ch-multi-toolbar .bp6-button:last-child");
			if (!main || !exit) throw new Error("Missing multi-view toolbar");
			return { mainW: main.clientWidth, mainSW: main.scrollWidth, exitRight: exit.getBoundingClientRect().right };
		});
		expect(narrow.mainSW).toBeLessThanOrEqual(narrow.mainW);
		expect(narrow.exitRight).toBeLessThanOrEqual(240);
		await page.getByRole("button", { name: "Exit multi-view", exact: true }).click();
		await page.locator(".gx-ch-head").waitFor();
		expect(await page.getByRole("region", { name: "Multi-view", exact: true }).count()).toBe(0);
	});
});
