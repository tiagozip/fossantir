import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "a", name: "Alpha", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };

type Page = Parameters<Parameters<typeof withChatStatePage>[1]>[0];

const activeLabel = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName ?? "");

const openRename = async (page: Page, hold: Promise<void>) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [] } }));
	await page.route("**/gotham/api/v1/channels/a", async (route) => {
		if (route.request().method() === "GET") return route.fulfill({ json: { data: channel } });
		await hold;
		return route.fulfill({ status: 503, json: {} });
	});
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.locator(".gx-ch-row").first().waitFor();
	await page.locator(".gx-ch-row").first().click({ button: "right" });
	await page.getByRole("menuitem", { name: "Rename channel" }).click();
	const field = page.getByRole("textbox", { name: "Channel name" });
	await field.waitFor();
	await field.fill("Renamed room");
	await field.press("Enter");
	return field;
};

test("the rename field keeps keyboard focus while the save is pending", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		let release = () => {};
		const hold = new Promise<void>((resolve) => { release = resolve; });
		await openRename(page, hold);
		await page.locator(".bp6-dialog .bp6-spinner").waitFor();
		expect(await activeLabel(page)).toBe("Channel name");
		release();
	});
}, 60_000);

test("a failed rename returns focus to the field so it can be retried", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		let release = () => {};
		const hold = new Promise<void>((resolve) => { release = resolve; });
		await openRename(page, hold);
		await page.locator(".bp6-dialog .bp6-spinner").waitFor();
		release();
		await page.getByText("Could not save changes. Try again.").waitFor();
		expect(await activeLabel(page)).toBe("Channel name");
	});
}, 60_000);

test("typing during a pending rename does not change the value being saved", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		let release = () => {};
		const hold = new Promise<void>((resolve) => { release = resolve; });
		const field = await openRename(page, hold);
		await page.locator(".bp6-dialog .bp6-spinner").waitFor();
		await page.keyboard.type("XYZ");
		expect(await field.inputValue()).toBe("Renamed room");
		release();
	});
}, 60_000);

test("Save members keeps keyboard focus while pending and after a failed save", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		let release = () => {};
		const hold = new Promise<void>((resolve) => { release = resolve; });
		const room = { ...channel, members: ["states", "p2"] };
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [room] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [] } }));
		await page.route("**/gotham/api/users/resolve", (route) => route.fulfill({ json: { data: { p2: { id: "p2", displayName: "Bob" }, states: { id: "states", displayName: "Me" } } } }));
		let puts = 0;
		await page.route("**/gotham/api/v1/channels/a", async (route) => {
			if (route.request().method() === "GET") return route.fulfill({ json: { data: room } });
			puts++;
			await hold;
			return route.fulfill({ status: 503, json: {} });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.locator(".gx-ch-row").first().waitFor();
		await page.locator(".gx-ch-row").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Manage members" }).click();
		const save = page.getByRole("button", { name: "Save members" });
		await save.waitFor();
		await save.focus();
		await page.keyboard.press("Enter");
		await page.locator(".bp6-dialog .bp6-spinner").waitFor();
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Save members");
		await page.keyboard.press("Enter");
		expect(puts).toBe(1);
		release();
		await page.locator(".bp6-dialog [role=alert]").waitFor();
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Save members");
	});
}, 60_000);

test("pressing Enter on the rename Save button keeps focus on it while pending", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		let release = () => {};
		const hold = new Promise<void>((resolve) => { release = resolve; });
		await openRename(page, hold);
		release();
		await page.getByText("Could not save changes. Try again.").waitFor();
		const save = page.locator(".bp6-dialog").getByRole("button", { name: "Save", exact: true });
		await save.focus();
		let hold2 = () => {};
		const second = new Promise<void>((resolve) => { hold2 = resolve; });
		await page.unroute("**/gotham/api/v1/channels/a");
		await page.route("**/gotham/api/v1/channels/a", async (route) => {
			if (route.request().method() === "GET") return route.fulfill({ json: { data: channel } });
			await second;
			return route.fulfill({ status: 503, json: {} });
		});
		await page.keyboard.press("Enter");
		await page.locator(".bp6-dialog .bp6-spinner").waitFor();
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Save");
		hold2();
	});
}, 60_000);

test("a second Enter on the pending rename Save sends only one request", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		let release = () => {};
		const hold = new Promise<void>((resolve) => { release = resolve; });
		let puts = 0;
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [] } }));
		await page.route("**/gotham/api/v1/channels/a", async (route) => {
			if (route.request().method() === "GET") return route.fulfill({ json: { data: channel } });
			puts++;
			await hold;
			return route.fulfill({ json: { data: { ...channel, name: "Renamed room" } } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.locator(".gx-ch-row").first().waitFor();
		await page.locator(".gx-ch-row").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Rename channel" }).click();
		const field = page.getByRole("textbox", { name: "Channel name" });
		await field.fill("Renamed room");
		await field.press("Enter");
		await page.locator(".bp6-dialog .bp6-spinner").waitFor();
		await page.keyboard.press("Enter");
		await page.keyboard.press("Enter");
		release();
		await page.locator(".bp6-dialog").waitFor({ state: "hidden" });
		expect(puts).toBe(1);
	});
}, 60_000);
