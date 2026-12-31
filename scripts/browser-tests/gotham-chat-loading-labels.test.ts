import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("the initial channel list spinner has an accessible status label", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		let release: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => { release = resolve; });
		await page.route("**/gotham/api/v1/channels", async (route) => {
			await gate;
			return route.fulfill({ json: { data: [{ id: "room", name: "General", kind: "channel", createdAt: "2025-01-01T00:00:00Z" }] } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const status = page.getByRole("status", { name: "Loading channels" });
		await status.waitFor();
		release?.();
		await status.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "General" }).waitFor();
	});
}, 60_000);
