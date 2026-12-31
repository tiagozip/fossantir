import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const people = [
	{ id: "u-alice", username: "alice", displayName: "Alice", active: true },
	{ id: "u-bob", username: "bob", displayName: "Bob", active: true },
];
const general = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };

const composingEnter = (el: Element) => {
	for (const type of ["keydown", "keyup"]) el.dispatchEvent(new KeyboardEvent(type, { key: "Enter", keyCode: 229, isComposing: false, bubbles: true, cancelable: true }));
};

const setup = async (page: Page) => {
	const posts: unknown[] = [];
	await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: people } }));
	await page.route("**/gotham/api/v1/channels", (route) => {
		if (route.request().method() !== "POST") return route.fulfill({ json: { data: [general] } });
		posts.push(route.request().postDataJSON());
		return route.fulfill({ json: { ...(route.request().postDataJSON() as object), id: "dm-alice" } });
	});
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.getByRole("button", { name: "General" }).first().waitFor();
	return posts;
};

test("a composing Enter in the new direct message picker does not start a conversation", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		const posts = await setup(page);
		await page.getByRole("button", { name: "New direct message" }).first().click();
		const input = page.getByRole("combobox", { name: "Message a person" });
		await input.fill("ali");
		await page.getByRole("option").filter({ hasText: "Alice" }).waitFor();
		await input.evaluate(composingEnter);
		await page.waitForTimeout(500);
		expect(posts).toHaveLength(0);
		expect(await input.count()).toBe(1);
		await input.press("Enter");
		await page.waitForFunction(() => new URL(location.href).searchParams.get("channel") === "dm-alice");
		expect(posts).toHaveLength(1);
	});
}, 180_000);

test("a composing Enter in Manage members does not add a person", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await setup(page);
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.getByRole("menuitem", { name: "Manage members" }).click();
		const dialog = page.getByRole("dialog", { name: "Manage members" });
		const field = dialog.locator(".bp6-tag-input input");
		await field.waitFor();
		const tags = () => dialog.locator(".bp6-tag").count();
		const before = await tags();
		await field.fill("ali");
		await page.getByRole("option").filter({ hasText: "Alice" }).waitFor();
		await field.evaluate(composingEnter);
		await page.waitForTimeout(500);
		expect(await tags()).toBe(before);
		await field.press("Enter");
		await page.waitForFunction((count) => document.querySelectorAll(".bp6-dialog .bp6-tag").length > count, before);
		expect(await tags()).toBe(before + 1);
	});
}, 180_000);

test("a composing Escape in the rename and topic fields keeps the dialog open", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await setup(page);
		for (const item of ["Rename channel", "Edit topic"]) {
			await page.getByRole("button", { name: "Channel actions" }).click();
			await page.getByRole("menuitem", { name: item }).click();
			const dialog = page.getByRole("dialog", { name: item });
			const field = dialog.getByRole("textbox");
			await field.waitFor();
			await field.fill("draft");
			await field.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, isComposing: false, bubbles: true, cancelable: true })));
			await page.waitForTimeout(500);
			expect(await dialog.count()).toBe(1);
			expect(await field.inputValue()).toBe("draft");
			await field.press("Escape");
			await dialog.waitFor({ state: "detached" });
		}
	});
}, 180_000);
