import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const rooms = [
	{ id: "general", name: "General", kind: "channel" },
	{ id: "operations", name: "Operations", kind: "channel" },
];
const root = { id: "root", channel: "general", author: "states", text: "General notes", createdAt: "2025-01-01T10:00:00Z" };

test("switching rooms closes the old thread and keeps its draft", () =>
	withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: rooms } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [root] } }));
		await page.goto("http://localhost:8931/workspace/gothamChatApp?channel=general");
		const thread = page.locator(".gx-ch-thread");
		const sidebar = page.locator(".gx-ch-side");
		const openThread = async () => {
			await page.getByRole("region", { name: "Messages", exact: true }).getByText(root.text, { exact: true }).click({ button: "right" });
			await page.getByRole("menuitem", { name: "Reply in thread", exact: true }).click();
		};
		const draft = thread.getByRole("textbox", { name: "Message", exact: true });
		await openThread();
		await draft.fill("Draft in General");
		await sidebar.getByRole("button", { name: "Operations", exact: true }).click();
		await page.getByPlaceholder("Message #Operations").waitFor();
		expect(await thread.count()).toBe(0);
		await sidebar.getByRole("button", { name: "General", exact: true }).click();
		await openThread();
		expect(await draft.inputValue()).toBe("Draft in General");
	}));
