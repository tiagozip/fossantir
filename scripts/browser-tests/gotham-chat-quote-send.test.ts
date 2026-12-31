import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const first = { id: "first", channel: "fixture-room", text: "First note", author: "states", createdAt: "2025-06-01T10:00:00Z" };
const second = { ...first, id: "second", text: "Second note", createdAt: "2025-06-01T10:01:00Z" };

test("a delayed sent quote does not clear the next quote target", () =>
	withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		const reply = Promise.withResolvers<void>();
		let sends = 0;
		await page.route("**/gotham/api/v1/messages*", async (route) => {
			if (route.request().method() === "GET") return route.fulfill({ json: { data: [first, second] } });
			const id = `sent-${++sends}`;
			await reply.promise;
			return route.fulfill({ json: { ...first, ...route.request().postDataJSON(), id } });
		});
		await page.goto("http://localhost:8931/workspace/gothamChatApp?channel=fixture-room");
		const room = page.getByRole("region", { name: "Messages", exact: true });
		const quote = async (text: string) => {
			await room.getByText(text, { exact: true }).first().click({ button: "right" });
			await page.getByRole("menuitem", { name: "Quote reply", exact: true }).click();
		};
		const send = async (text: string) => {
			const editor = room.getByRole("textbox", { name: "Message", exact: true });
			await editor.fill(text);
			const request = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/v1/messages"));
			await editor.press("Enter");
			return (await request).postDataJSON();
		};
		await quote(first.text);
		expect(await send("First reply")).toMatchObject({ replyTo: first.id });
		try {
			await quote(second.text);
			await room.locator(".gx-ch-replying").getByText(second.text, { exact: true }).waitFor();
		} finally {
			reply.resolve();
		}
		await room.getByText("First reply", { exact: true }).waitFor();
		expect(await room.locator(".gx-ch-replying").getByText(second.text, { exact: true }).count()).toBe(1);
		expect(await send("Second reply")).toMatchObject({ replyTo: second.id });
	}));
