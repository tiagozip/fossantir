import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

for (const reopen of [false, true]) test(reopen ? "reopening a message editor does not start a competing save" : "a completed message edit save preserves text typed while saving", () =>
	withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		const message = { id: "note", channel: "fixture-room", author: "states", text: "Original note", createdAt: "2025-01-01T00:00:00Z" };
		let release = () => {};
		const held = new Promise<void>((resolve) => { release = resolve; });
		const writes: string[] = [];
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [message] } }));
		await page.route("**/gotham/api/v1/messages/note", async (route) => {
			const { text } = route.request().postDataJSON();
			writes.push(text);
			if (writes.length === 1) await held;
			await route.fulfill({ json: { ...message, text, editedAt: "2025-01-02T00:00:00Z" } });
		});
		try {
			await page.goto("http://localhost:8931/workspace/gothamChatApp");
			await page.getByText("Original note", { exact: true }).click({ button: "right" });
			await page.getByText("Edit message", { exact: true }).last().click();
			const field = page.getByRole("textbox", { name: "Edit message", exact: true });
			await field.fill("First edit");
			const requested = page.waitForRequest((request) => request.method() === "PUT" && request.url().endsWith("/messages/note"));
			await field.press("Enter");
			await requested;
			if (reopen) {
				await field.press("Escape");
				await page.getByText("Original note", { exact: true }).click({ button: "right" });
				await page.getByText("Edit message", { exact: true }).last().click();
			}
			await field.fill("Newer draft");
			if (reopen) {
				await field.press("Enter");
				await page.getByRole("alert").getByText("A save is already in progress. Try again when it finishes.").waitFor({ timeout: 3000 });
				expect(writes).toEqual(["First edit"]);
			}
			release();
			await page.locator("#gx-msg-note .gx-ch-edited").waitFor();
			expect(await field.count()).toBe(1);
			expect(await field.inputValue()).toBe("Newer draft");
			await field.press("Enter");
			await field.waitFor({ state: "detached" });
			expect(writes).toEqual(["First edit", "Newer draft"]);
			await page.getByText("Newer draft", { exact: true }).waitFor();
		} finally {
			release();
		}
	}));
