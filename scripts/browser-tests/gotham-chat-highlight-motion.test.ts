import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };
const messages = [
	{ id: "m1", channel: "fixture-room", author: "states", text: "first pinned note", pinned: true, createdAt: "2025-01-02T00:00:00Z" },
	{ id: "m2", channel: "fixture-room", author: "states", text: "later note", createdAt: "2025-01-03T00:00:00Z" },
];

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const jump = async (page: Page) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: messages } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.locator(".gx-ch-row").first().waitFor();
	await page.getByRole("button", { name: "Pinned messages" }).click();
	await page.locator(".gx-ch-pin").first().click();
	await page.locator("#gx-msg-m1.gx-highlight").waitFor();
	return page.locator("#gx-msg-m1");
};

test("a jumped-to message is still marked under reduced motion", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		const message = await jump(page);
		const style = await message.evaluate((el) => ({ animation: getComputedStyle(el).animationName, background: getComputedStyle(el).backgroundColor }));
		expect(style.animation).toBe("none");
		expect(style.background).not.toBe("rgba(0, 0, 0, 0)");
	});
}, 180_000);

test("a jumped-to message gets a system outline in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.emulateMedia({ forcedColors: "active" });
		const message = await jump(page);
		const outline = await message.evaluate((el) => ({ style: getComputedStyle(el).outlineStyle, width: getComputedStyle(el).outlineWidth }));
		expect(outline).toEqual({ style: "solid", width: "2px" });
		await page.locator("#gx-msg-m1.gx-highlight").waitFor({ state: "detached", timeout: 6000 });
		expect(await message.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
	});
}, 180_000);
