import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("shows emoji skin tone and cursor in forced colors", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.emulateMedia({ forcedColors: "active" });
		await page.route("**/gotham/assets/emoji.json", (route) => route.fulfill({ json: [["😀", "face", 0, "happy"], ["🐻", "bear", 3, "animal"]] }));
		await page.goto("http://chat.test/workspace/gothamChatApp");
		await page.getByRole("button", { name: "Insert emoji" }).click();
		const picker = page.getByRole("dialog", { name: "Emoji picker" });
		const face = picker.getByRole("button", { name: "face", exact: true });
		await face.waitFor();
		const activeTone = picker.getByRole("button", { name: "Default skin tone" });
		const idleTone = picker.getByRole("button", { name: "Skin tone 1" });
		expect(await activeTone.getAttribute("aria-pressed")).toBe("true");
		expect(await activeTone.evaluate((element) => getComputedStyle(element).borderLeftWidth)).not.toBe(await idleTone.evaluate((element) => getComputedStyle(element).borderLeftWidth));
		const bear = picker.getByRole("button", { name: "bear", exact: true });
		expect(await face.evaluate((element) => getComputedStyle(element).borderLeftWidth)).not.toBe(await bear.evaluate((element) => getComputedStyle(element).borderLeftWidth));
		const animals = picker.getByRole("tab", { name: "Animals and nature" });
		const smileys = picker.getByRole("tab", { name: "Smileys and emotion" });
		await animals.click();
		expect(await animals.getAttribute("aria-selected")).toBe("true");
		expect(await animals.evaluate((element) => getComputedStyle(element).borderBottomColor)).not.toBe(await smileys.evaluate((element) => getComputedStyle(element).borderBottomColor));
		await idleTone.click();
		expect(await idleTone.evaluate((element) => ({ focused: element === document.activeElement, pressed: element.getAttribute("aria-pressed"), border: getComputedStyle(element).borderLeftWidth }))).toEqual({ focused: true, pressed: "true", border: "2px" });
		await bear.hover();
		expect(await bear.evaluate((element) => ({ active: element.classList.contains("gx-active"), border: getComputedStyle(element).borderLeftWidth }))).toEqual({ active: true, border: "2px" });
		await activeTone.click();
		await picker.getByRole("textbox", { name: "Search emoji" }).focus();
		await page.keyboard.press("Tab");
		expect(await activeTone.evaluate((element) => ({ focused: element === document.activeElement, border: getComputedStyle(element).borderLeftWidth, outline: getComputedStyle(element).outlineStyle }))).toEqual({ focused: true, border: "2px", outline: "solid" });
		await page.emulateMedia({ forcedColors: "none" });
		expect(await activeTone.evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe("0px");
		expect(await face.evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe("0px");
	});
});
