import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const origin = "http://localhost:8930";

const people = [
	{ id: "mention-1", username: "alice", displayName: "Alice", active: true },
	{ id: "mention-2", username: "bob", displayName: "Bob", active: true },
];

test("Tab accepts the selected mention suggestion and keeps the composer focused", async () => {
	await withChatStatePage({ width: 1280, height: 900 }, async (page) => {
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: people } }));
		await page.goto(`${origin}/workspace/gothamChatApp`);
		const input = page.getByRole("textbox", { name: "Message", exact: true });
		await input.waitFor();
		await input.fill("@");
		const alice = page.getByRole("menuitem", { name: /Alice/ });
		const bob = page.getByRole("menuitem", { name: /Bob/ });
		await alice.waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-search-menu .bp6-active"));
		await input.press("ArrowDown");
		expect(await bob.getAttribute("class")).toContain("bp6-active");
		await input.press("Tab");
		await alice.waitFor({ state: "hidden" });
		expect(await input.inputValue()).toBe("@Bob ");
		expect(await input.evaluate((element: Element) => element === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-ch-suggest-popover").count()).toBe(0);
		await input.fill("@Bob and @");
		await alice.waitFor();
		await input.press("Shift+Tab");
		await alice.waitFor({ state: "hidden" });
		expect(await input.inputValue()).toBe("@Bob and @");
		expect(await page.locator(".gx-ch-suggest-popover").count()).toBe(0);
	});
}, 60_000);

test("Tab leaves the composer when no mention suggestion is available", async () => {
	await withChatStatePage({ width: 1280, height: 900 }, async (page) => {
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [] } }));
		await page.goto(`${origin}/workspace/gothamChatApp`);
		const input = page.getByRole("textbox", { name: "Message", exact: true });
		await input.waitFor();
		await input.fill("@zzz");
		await page.getByRole("menuitem", { name: "No matching people or objects", exact: true }).waitFor();
		await input.press("Tab");
		expect(await input.inputValue()).toBe("@zzz");
		expect(await input.evaluate((element: Element) => element === document.activeElement)).toBe(false);
		await page.locator(".gx-ch-suggest-popover").waitFor({ state: "hidden" });
		expect(await page.locator(".gx-ch-suggest-popover").count()).toBe(0);
	});
}, 60_000);
