import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const origin = "http://localhost:8930";

test("the selected channel uses the reference neutral fill without a blue edge", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.goto(`${origin}/workspace/gothamChatApp`);
		const selected = page.locator(".gx-ch-row.gx-active").first();
		await selected.waitFor();
		await page.mouse.move(1000, 600);
		if (process.env.CHAT_SELECTED_SCREENSHOT) await selected.screenshot({ path: process.env.CHAT_SELECTED_SCREENSHOT });
		const style = await selected.evaluate((element: Element) => {
			const css = getComputedStyle(element);
			return { fill: css.backgroundColor, shadow: css.boxShadow };
		});
		expect(style.fill).toBe("rgb(76, 82, 94)");
		expect(style.shadow).toBe("none");
		await selected.focus();
		expect(await selected.evaluate((element: Element) => element === document.activeElement)).toBe(true);
		expect(await selected.evaluate((element: Element) => getComputedStyle(element).backgroundColor)).toBe("rgb(76, 82, 94)");
	});
}, 60_000);
