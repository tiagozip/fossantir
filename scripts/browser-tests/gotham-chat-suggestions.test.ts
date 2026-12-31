import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const origin = "http://localhost:8930";

test("mention suggestions track keyboard selection and keep composer focus", async () => {
	await withChatStatePage({ width: 1280, height: 900 }, async (page) => {
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [
			{ id: "suggest-1", username: "alice", displayName: "Alice", active: true },
			{ id: "suggest-2", username: "bob", displayName: "Bob", active: true },
		] } }));
		await page.goto(`${origin}/workspace/gothamChatApp`);
		const input = page.getByRole("textbox", { name: "Message", exact: true });
		await input.waitFor();
		await input.fill("@");
		const alice = page.getByRole("menuitem", { name: /Alice/ });
		const bob = page.getByRole("menuitem", { name: /Bob/ });
		await alice.waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-search-menu .bp6-active"));
		expect(await alice.getAttribute("class")).toContain("bp6-active");
		await input.press("ArrowDown");
		expect(await bob.getAttribute("class")).toContain("bp6-active");
		if (process.env.CHAT_SCREENSHOT) await page.screenshot({ path: process.env.CHAT_SCREENSHOT });
		await input.press("ArrowUp");
		expect(await alice.getAttribute("class")).toContain("bp6-active");
		await input.press("ArrowDown");
		await input.press("Enter");
		expect(await input.inputValue()).toBe("@Bob ");
		expect(await input.evaluate((element: Element) => element === document.activeElement)).toBe(true);
		await input.fill("@");
		await alice.waitFor();
		await input.press("Escape");
		await alice.waitFor({ state: "hidden" });
		expect(await alice.count()).toBe(0);
		expect(await input.inputValue()).toBe("@");
		await input.fill("");
	});
}, 60_000);
