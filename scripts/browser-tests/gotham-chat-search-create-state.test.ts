import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("New channel exits Search Chat results and focuses the visible creation field", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		const posts: unknown[] = [];
		await page.route("**/gotham/api/v1/channels", (route) => {
			if (route.request().method() === "POST") {
				posts.push(route.request().postDataJSON());
				return route.fulfill({ json: { id: "unexpected", name: "New draft", kind: "channel" } });
			}
			return route.fulfill({ json: { data: [{ id: "fixture-room", name: "General", kind: "channel", members: ["states"] }] } });
		});
		await page.route("**/gotham/api/chat/search?*", (route) => route.fulfill({ json: { query: "missing", channels: [], messages: [] } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.getByRole("menuitem", { name: "Multi-view", exact: true }).click();
		await page.locator(".gx-ch-view-menu-portal").waitFor({ state: "hidden" });
		const search = page.getByRole("textbox", { name: "Search Chat", exact: true });
		await search.fill("missing");
		const results = page.getByRole("region", { name: "Chat search results" });
		await results.getByText('No results for "missing"', { exact: true }).waitFor();
		await page.locator(".gx-ch-multi-search").getByRole("button", { name: "New channel", exact: true }).click();
		const input = page.getByRole("textbox", { name: "New channel name", exact: true });
		expect(await input.count()).toBe(1);
		expect(await search.inputValue()).toBe("");
		expect(await results.count()).toBe(0);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "New channel name");
		await page.keyboard.type("New draft");
		expect(await input.inputValue()).toBe("New draft");
		await input.press("Escape");
		expect(await input.count()).toBe(0);
		expect(posts).toHaveLength(0);
		await page.locator(".gx-ch-multi-search").getByRole("button", { name: "New channel", exact: true }).click();
		await input.fill("Next channel");
		await input.press("Tab");
		await page.waitForFunction(() => !document.querySelector('input[aria-label="New channel name"]'));
		expect(posts).toHaveLength(1);
		expect(posts[0]).toMatchObject({ name: "Next channel" });
	});
});
