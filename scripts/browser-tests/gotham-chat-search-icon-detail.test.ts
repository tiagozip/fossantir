import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("styles only the default sidebar search glyph and placeholder", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.goto("http://chat.test/workspace/gothamChatApp");
		const input = page.getByRole("textbox", { name: "Search channels" });
		const icon = page.locator(".gx-ch-search").filter({ has: input }).locator(".bp6-icon-search svg");
		await input.waitFor();
		const measure = () => icon.evaluate((element) => {
			const svg = element.getBoundingClientRect();
			const box = element.closest(".gx-ch-search")?.querySelector("input")?.getBoundingClientRect();
			if (!box) throw new Error("Missing search input");
			return { width: svg.width, height: svg.height, centerX: svg.x + svg.width / 2 - box.x, centerY: svg.y + svg.height / 2 - box.y };
		});
		const paint = async () => ({
			fill: await icon.evaluate((element) => getComputedStyle(element).fill),
			inputSize: await input.evaluate((element) => getComputedStyle(element).fontSize),
			placeholder: await input.evaluate((element) => {
				const style = getComputedStyle(element, "::placeholder");
				return { size: style.fontSize, color: style.color, spacing: style.letterSpacing };
			}),
		});
		expect(await measure()).toEqual({ width: 13, height: 13, centerX: 12, centerY: 12 });
		const defaultPaint = { fill: "rgb(171, 179, 191)", inputSize: "13px", placeholder: { size: "11px", color: "rgb(143, 153, 168)", spacing: "0.125px" } };
		expect(await paint()).toEqual(defaultPaint);
		for (const appearance of ["gx-ch-multiview", "gx-ch-europa"]) {
			await page.locator(".gx-ch").evaluate((root, mode) => {
				root.classList.remove("gx-ch-europa", "gx-ch-multiview");
				root.classList.add(mode);
			}, appearance);
			expect((await measure()).width).toBe(16);
			const current = await paint();
			expect(current.fill).not.toBe(defaultPaint.fill);
			expect(current.placeholder.size).toBe(current.inputSize);
			expect(current.placeholder.spacing).toBe("normal");
		}
	});
});
