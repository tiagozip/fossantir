import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdAt: "2025-01-01T00:00:00Z" };
const message = { id: "m2", channel: channel.id, author: "states", text: "Acknowledged", createdAt: "2025-01-02T10:05:00Z" };

const open = async (page: Parameters<Parameters<typeof withChatStatePage>[1]>[0]) => {
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [message] } }));
	await page.goto("http://localhost:8930/workspace/gothamChatApp");
	await page.getByText("Acknowledged", { exact: true }).waitFor();
};

test("shared files aside starts closed at narrow widths so the transcript stays usable", async () => {
	await withChatStatePage({ width: 320, height: 640 }, async (page) => {
		await open(page);
		expect(await page.locator(".gx-ch-panel").count()).toBe(0);
		await page.getByText("Acknowledged", { exact: true }).click({ button: "right", timeout: 5000 });
		const remove = page.getByRole("menuitem", { name: "Delete message" });
		await remove.waitFor();
		await page.keyboard.press("Escape");
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View" }).click();
		await page.getByRole("menuitem", { name: "Shared files" }).click();
		await page.locator(".gx-ch-panel").waitFor();
		const box = await page.locator(".gx-ch-panel").boundingBox();
		expect(box && box.x >= 0 && box.x + box.width <= 320).toBe(true);
	});
}, 60_000);

test("shared files aside stays open by default at wide widths", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await open(page);
		await page.locator(".gx-ch-panel").waitFor();
	});
}, 60_000);
