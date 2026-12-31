import { expect, test } from "bun:test";
import type { Page } from "playwright";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const strokes = (page: Page) =>
	page.getByRole("status", { name: "Loading messages" }).evaluate((el) => {
		const read = (name: string) => getComputedStyle(el.querySelector(`.bp6-spinner-${name}`) as Element).stroke;
		return { head: read("head"), track: read("track"), canvasText: getComputedStyle(document.body).color };
	});

test("the loading spinner uses system colors in forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.emulateMedia({ forcedColors: "active" });
		await page.route("**/gotham/api/v1/messages*", () => {});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByRole("status", { name: "Loading messages" }).waitFor();
		const seen = await strokes(page);
		expect(seen.head).toBe(seen.canvasText);
		expect(seen.track).not.toBe("rgba(17, 20, 24, 0.5)");
		expect(seen.track).not.toBe(seen.head);
	});
}, 180_000);

test("the loading spinner keeps its normal paint outside forced colors", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.route("**/gotham/api/v1/messages*", () => {});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByRole("status", { name: "Loading messages" }).waitFor();
		const seen = await strokes(page);
		expect(seen.head).toBe("rgb(143, 153, 168)");
		expect(seen.track).toBe("rgba(17, 20, 24, 0.5)");
	});
}, 180_000);
