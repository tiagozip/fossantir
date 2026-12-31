import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const archivedRoom = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], archived: true };
const origin = "http://localhost:8931";

for (const moveFocus of [false, true]) {
	test(moveFocus ? "unarchive leaves focus where the user moved it while saving" : "keyboard unarchive moves focus from the archived footer to the composer", () =>
		withChatStatePage({ width: 1280, height: 800 }, async (page) => {
			const response = Promise.withResolvers<void>();
			await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [archivedRoom] } }));
			await page.route(`**/gotham/api/v1/channels/${archivedRoom.id}`, async (route) => {
				await response.promise;
				await route.fulfill({ json: { ...archivedRoom, archived: false } });
			});
			await page.goto(`${origin}/workspace/gothamChatApp?channel=${archivedRoom.id}`);
			const room = page.getByRole("region", { name: "Messages", exact: true });
			const unarchive = room.getByRole("button", { name: "Unarchive", exact: true });
			await unarchive.focus();
			const saving = page.waitForRequest((request) => request.method() === "PUT" && request.url().endsWith(`/channels/${archivedRoom.id}`));
			await unarchive.press("Enter");
			expect((await saving).postDataJSON()).toMatchObject({ archived: false });
			const search = page.getByRole("textbox", { name: "Search channels" });
			if (moveFocus) await search.focus();
			response.resolve();
			const composer = room.getByRole("textbox", { name: "Message", exact: true });
			await composer.waitFor();
			const target = moveFocus ? search : composer;
			await expect(target.evaluate((element) => element === document.activeElement)).resolves.toBe(true);
		}));
}
