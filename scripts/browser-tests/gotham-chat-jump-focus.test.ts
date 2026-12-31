import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "a", name: "Alpha", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };
const messages = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, channel: "a", author: "states", text: `message number ${i}`, createdAt: `2025-01-02T00:${String(i).padStart(2, "0")}:00Z` }));

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const scrolledUp = async (page: Page, archived = false) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [{ ...channel, archived }] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: messages } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.locator(".gx-ch-row").first().waitFor();
	await page.getByText("message number 39").first().waitFor();
	await page.locator(".gx-ch-jump").waitFor({ state: "detached" }).catch(() => undefined);
	await page.evaluate(() => {
		for (const node of document.querySelectorAll<HTMLElement>("div")) if (node.scrollHeight > node.clientHeight + 200 && getComputedStyle(node).overflowY !== "visible") node.scrollTop = 0;
	});
	await page.getByRole("button", { name: "Jump to latest" }).waitFor();
};

test("Jump to latest by keyboard hands focus to the composer", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await scrolledUp(page);
		await page.getByRole("button", { name: "Jump to latest" }).focus();
		await page.keyboard.press("Enter");
		await page.getByRole("button", { name: "Jump to latest" }).waitFor({ state: "detached" });
		expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("TEXTAREA");
		await page.keyboard.type("caught up");
		expect(await page.locator("textarea").first().inputValue()).toBe("caught up");
	});
}, 60_000);

test("Jump to latest by mouse also reaches the newest message", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await scrolledUp(page);
		await page.getByRole("button", { name: "Jump to latest" }).click();
		await page.getByRole("button", { name: "Jump to latest" }).waitFor({ state: "detached" });
		expect(await page.getByText("message number 39").first().isVisible()).toBe(true);
	});
}, 60_000);
