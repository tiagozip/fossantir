import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const origin = "http://localhost:8930";
const person = { id: "u-alice", username: "alice", displayName: "Alice", active: true };

test("a repeated direct-message failure returns keyboard focus to the person field", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [person] } }));
		await page.route("**/gotham/api/v1/channels", (route) => {
			if (route.request().method() === "POST") return route.fulfill({ status: 503, json: {} });
			return route.fulfill({ json: { data: [{ id: "general", name: "General", kind: "channel", members: ["states"] }] } });
		});
		await page.goto(`${origin}/workspace/gothamChatApp`);
		await page.getByRole("button", { name: "New direct message", exact: true }).first().click();
		const input = page.getByRole("combobox", { name: "Message a person" });
		await input.fill("Alice");
		await page.getByRole("option").filter({ hasText: "Alice" }).click();
		const alert = page.getByRole("alert").filter({ hasText: "Could not start message with Alice." });
		await alert.waitFor();
		const retry = alert.getByRole("button", { name: "Try again", exact: true });
		await retry.focus();
		await page.keyboard.press("Enter");
		await alert.waitFor();
		expect(await input.evaluate((element) => element === document.activeElement)).toBe(true);
	});
}, 60_000);
