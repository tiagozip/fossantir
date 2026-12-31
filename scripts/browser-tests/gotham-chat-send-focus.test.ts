import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "a", name: "Alpha", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const activeTag = (page: Page) => page.evaluate(() => document.activeElement?.tagName ?? "");

const open = async (page: Page, post: (route: { fulfill: (response: { status?: number; json?: unknown }) => Promise<void> }) => Promise<void>) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.request().method() === "POST" ? post(route) : route.fulfill({ json: { data: [] } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.locator(".gx-ch-row").first().waitFor();
	await page.locator("textarea").first().fill("hello");
	await page.getByRole("button", { name: "Send" }).focus();
	await page.keyboard.press("Enter");
};

test("sending from the Send button leaves focus in the composer, not on the body", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		let posted = 0;
		await open(page, (route) => {
			posted++;
			return route.fulfill({ json: { data: { id: "m1", channel: "a", author: "states", text: "hello", createdAt: "2025-01-02T00:00:00Z" } } });
		});
		await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA", undefined, { timeout: 4000 }).catch(() => undefined);
		expect(await activeTag(page)).toBe("TEXTAREA");
		expect(posted).toBe(1);
		await page.keyboard.type("again");
		expect(await page.locator("textarea").first().inputValue()).toBe("again");
	});
}, 60_000);

test("a failed send from the Send button also leaves focus in the composer", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await open(page, (route) => route.fulfill({ status: 503, json: {} }));
		await page.getByText("Could not send message. Try again.").waitFor();
		await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA", undefined, { timeout: 4000 }).catch(() => undefined);
		expect(await activeTag(page)).toBe("TEXTAREA");
		expect(await page.locator("textarea").first().inputValue()).toBe("hello");
	});
}, 60_000);

test("sending with Enter in the textarea keeps focus there", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.request().method() === "POST"
			? route.fulfill({ json: { data: { id: "m1", channel: "a", author: "states", text: "typed", createdAt: "2025-01-02T00:00:00Z" } } })
			: route.fulfill({ json: { data: [] } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.locator(".gx-ch-row").first().waitFor();
		const area = page.locator("textarea").first();
		await area.fill("typed");
		await area.press("Enter");
		await page.waitForTimeout(400);
		expect(await activeTag(page)).toBe("TEXTAREA");
	});
}, 60_000);
