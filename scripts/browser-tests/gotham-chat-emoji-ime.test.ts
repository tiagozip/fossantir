import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const press = (key: string, composing: boolean) =>
	new KeyboardEvent("keydown", { key, keyCode: composing ? 229 : key === "Enter" ? 13 : 0, isComposing: false, bubbles: true, cancelable: true });

test("a composing Enter in emoji search does not pick an emoji", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.route("**/gotham/assets/emoji.json", (route) => route.fulfill({ json: [["😀", "face", 0, "happy"], ["🐻", "bear", 3, "animal"]] }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByRole("button", { name: "Insert emoji" }).click();
		const search = page.getByRole("textbox", { name: "Search emoji" });
		await search.waitFor();
		await search.fill("fa");
		const composer = page.getByRole("textbox", { name: "Message", exact: true });
		await search.evaluate((el, source) => el.dispatchEvent(new Function(`return (${source})("Enter", true)`)() as Event), press.toString());
		await page.waitForTimeout(300);
		expect(await page.getByRole("dialog", { name: "Emoji picker" }).count()).toBe(1);
		expect(await composer.inputValue()).toBe("");
		await search.press("Enter");
		await page.getByRole("dialog", { name: "Emoji picker" }).waitFor({ state: "detached" });
		expect(await composer.inputValue()).toBe("😀");
	});
}, 180_000);

test("a composing arrow key in emoji search does not move the active emoji", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.route("**/gotham/assets/emoji.json", (route) => route.fulfill({ json: [["😀", "face", 0, "happy"], ["😂", "fall", 0, "laugh"]] }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByRole("button", { name: "Insert emoji" }).click();
		const search = page.getByRole("textbox", { name: "Search emoji" });
		await search.waitFor();
		await search.fill("fa");
		const activeName = () => page.evaluate(() => document.querySelector(".gx-emoji-cell.gx-active")?.getAttribute("aria-label") ?? "");
		const first = await activeName();
		expect(first).not.toBe("");
		await search.evaluate((el, source) => el.dispatchEvent(new Function(`return (${source})("ArrowRight", true)`)() as Event), press.toString());
		await page.waitForTimeout(200);
		expect(await activeName()).toBe(first);
		await search.press("ArrowRight");
		await page.waitForTimeout(200);
		expect(await activeName()).not.toBe(first);
	});
}, 180_000);
