import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("distinguishes the selected channel and reaction in forced colors", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.emulateMedia({ forcedColors: "active" });
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [
			{ id: "fixture-room", name: "General", kind: "channel", members: ["states"] },
			{ id: "other", name: "Other", kind: "channel", members: ["states"] },
		] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [
			{ id: "root", channel: "fixture-room", author: "states", text: "Hello", createdAt: "2025-01-01T10:00:00Z", reactions: { "👍": ["states"], "🎉": ["other"] } },
		] } }));
		await page.goto("http://chat.test/workspace/gothamChatApp?channel=fixture-room");
		const selected = page.locator(".gx-ch-row.gx-active");
		const idle = page.locator(".gx-ch-row").filter({ hasText: "Other" });
		await selected.waitFor();
		const selectedStyle = await selected.evaluate((element) => getComputedStyle(element).borderLeftWidth);
		const idleStyle = await idle.evaluate((element) => getComputedStyle(element).borderLeftWidth);
		expect(selectedStyle).not.toBe(idleStyle);
		expect(await selected.getAttribute("aria-current")).toBe("page");
		await selected.hover();
		expect(await selected.evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe("3px");
		const pressed = page.locator(".gx-ch-reaction[aria-pressed=true]");
		const unpressed = page.locator(".gx-ch-reaction[aria-pressed=false]");
		await pressed.waitFor();
		const pressedStyle = await pressed.evaluate((element) => getComputedStyle(element).borderLeftWidth);
		const unpressedStyle = await unpressed.evaluate((element) => getComputedStyle(element).borderLeftWidth);
		expect(unpressedStyle).toBe("1px");
		expect(pressedStyle).toBe("2px");
		expect(pressedStyle).not.toBe(unpressedStyle);
		await unpressed.hover();
		expect(await unpressed.evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe("1px");
		await pressed.hover();
		expect(await pressed.evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe("2px");
		await pressed.focus();
		expect(await pressed.evaluate((element) => ({ border: getComputedStyle(element).borderLeftWidth, outline: getComputedStyle(element).outlineStyle }))).toEqual({ border: "2px", outline: "solid" });
		await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
		expect(await unpressed.evaluate((element) => {
			const style = getComputedStyle(element);
			return { width: style.borderLeftWidth, visible: style.borderLeftColor !== style.backgroundColor };
		})).toEqual({ width: "1px", visible: true });
		expect(await pressed.evaluate((element) => {
			const style = getComputedStyle(element);
			return { width: style.borderLeftWidth, visible: style.borderLeftColor !== style.backgroundColor };
		})).toEqual({ width: "2px", visible: true });
		await page.emulateMedia({ forcedColors: "none" });
		expect(await selected.evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe("0px");
		expect(await pressed.evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe("0px");
		expect(await unpressed.evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe("0px");
	});
});
