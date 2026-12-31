import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("switching rooms clears the previous room's artifact target", () =>
	withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [
			{ id: "general", name: "General", kind: "channel" },
			{ id: "review", name: "Review", kind: "channel" },
		] } }));
		await page.goto("http://localhost:8931/workspace/gothamChatApp?channel=general&appearance=europa");
		const room = page.getByRole("region", { name: "Messages", exact: true });
		const startDrag = () => room.evaluate((element) => {
			const dataTransfer = new DataTransfer();
			dataTransfer.setData("text/uri-list", `${location.origin}/workspace/slidesHomeApp?deck=deck`);
			element.dispatchEvent(new DragEvent("dragover", { dataTransfer, bubbles: true, cancelable: true }));
		});
		const overlay = room.getByText("DROP HERE", { exact: true });
		await startDrag();
		await overlay.waitFor();
		await page.locator(".gx-ch-side").getByRole("button", { name: "Review", exact: true }).click();
		expect(await overlay.count()).toBe(0);
		await startDrag();
		await overlay.waitFor();
		await page.evaluate(() => {
			history.pushState(null, "", "?channel=general&appearance=europa");
			window.dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.locator('.gx-ch-side [aria-current="page"]').getByText("General", { exact: true }).waitFor();
		expect(await overlay.count()).toBe(0);
		await startDrag();
		await overlay.waitFor();
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
		await page.getByRole("button", { name: "Exit multi-view", exact: true }).click();
		await room.waitFor();
		expect(await overlay.count()).toBe(0);
		await startDrag();
		await overlay.waitFor();
		await page.evaluate(() => document.body.dispatchEvent(new DragEvent("dragend", { bubbles: true })));
		expect(await overlay.count()).toBe(0);
	}));
