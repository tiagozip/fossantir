import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const rooms = [
	{ id: "general", name: "General", kind: "channel" },
	{ id: "operations", name: "Operations", kind: "channel" },
];
const root = { id: "root", channel: "operations", author: "states", text: "Operational notes", createdAt: "2025-01-01T10:00:00Z" };
const reply = { ...root, id: "reply", parentId: root.id, text: "Northern route is open", createdAt: "2025-01-01T10:01:00Z" };

for (const deepLink of [false, true]) {
	test(deepLink ? "a message deep link exits Multi-view and opens the target thread" : "selecting a Search Chat reply in another room opens and highlights its thread", () =>
		withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: rooms } }));
			await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [root, reply] } }));
			await page.route("**/gotham/api/chat/search?*", (route) => route.fulfill({ json: { query: "northern", channels: [], messages: [{ ...reply, channelName: "Operations" }] } }));
			await page.goto("http://localhost:8931/workspace/gothamChatApp?channel=general");
			const sidebar = page.locator(".gx-ch-side");
			await sidebar.getByRole("button", { name: "General", exact: true }).waitFor();
			await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
			await page.getByRole("menuitem", { name: "Multi-view", exact: true }).click();
			await page.getByRole("region", { name: "Multi-view", exact: true }).waitFor();
			const highlighted = await page.evaluateHandle(() => ({ id: "" }));
			await highlighted.evaluate((result) => {
				const observer = new MutationObserver(() => {
					const id = document.querySelector<HTMLElement>(".gx-ch-thread .gx-highlight")?.dataset.threadId;
					if (!id) return;
					result.id = id;
					observer.disconnect();
				});
				observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
			});
			if (deepLink) {
				await page.evaluate(() => {
					history.pushState(null, "", "/workspace/gothamChatApp?channel=operations&message=reply");
					dispatchEvent(new PopStateEvent("popstate"));
				});
			} else {
				await sidebar.getByRole("textbox", { name: "Search Chat" }).fill("northern");
				await page.getByRole("region", { name: "Chat search results" }).getByRole("button", { name: /Northern route is open/ }).click();
			}
			await page.getByRole("region", { name: "Messages", exact: true }).getByText(root.text, { exact: true }).first().waitFor({ timeout: 7000 });
			await page.locator(".gx-ch-thread").getByText(reply.text, { exact: true }).waitFor({ timeout: 7000 });
			expect(new URL(page.url()).searchParams.get("channel")).toBe("operations");
			expect(await highlighted.jsonValue()).toEqual({ id: reply.id });
		}));
}
