import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("matches default room subtitle scale and intro vertical spacing without shifting messages", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		let releaseMessages: () => void = () => undefined;
		const messagesGate = new Promise<void>((resolve) => {
			releaseMessages = resolve;
		});
		await page.route("**/gotham/api/v1/messages", async (route) => {
			await messagesGate;
			await route.fulfill({
				json: {
					data: [
						{
							id: "note",
							channel: "fixture-room",
							author: "states",
							text: "Can someone please take a look at this and import it later?",
							createdAt: "2025-06-01T10:00:00Z",
						},
					],
				},
			});
		});
		await page.goto("http://chat.test/workspace/gothamChatApp?channel=fixture-room");
		const spinner = page.getByRole("status", { name: "Loading messages" });
		const heading = page.locator(".gx-ch-intro h2");
		await spinner.waitFor();
		await heading.waitFor();
		const loadingBounds = await page.evaluate(() => {
			const loadBox = document.querySelector('[aria-label="Loading messages"]')?.getBoundingClientRect();
			const introBox = document.querySelector(".gx-ch-intro")?.getBoundingClientRect();
			if (!loadBox || !introBox) throw new Error("Missing loading or intro box");
			return { nonOverlapping: introBox.top >= loadBox.bottom };
		});
		expect(loadingBounds).toEqual({ nonOverlapping: true });
		releaseMessages();
		await page.locator(".gx-ch-msg").first().waitFor();
		const measure = () =>
			page.evaluate(() => {
				const sub = document.querySelector(".gx-ch-head-sub");
				const stream = document.querySelector(".gx-ch-stream");
				const intro = document.querySelector(".gx-ch-intro");
				const title = document.querySelector(".gx-ch-intro h2");
				const members = document.querySelector(".gx-ch-members");
				const msg = document.querySelector(".gx-ch-msg");
				if (!sub || !stream || !intro || !title || !members || !msg) throw new Error("Missing room detail nodes");
				return {
					subFontSize: getComputedStyle(sub).fontSize,
					subLineHeight: getComputedStyle(sub).lineHeight,
					streamPaddingTop: getComputedStyle(stream).paddingTop,
					introPaddingTop: getComputedStyle(intro).paddingTop,
					membersMarginTop: getComputedStyle(members).marginTop,
					headingOffsetTop: title.getBoundingClientRect().top - stream.getBoundingClientRect().top,
					messageOffsetFromStream: Math.round(msg.getBoundingClientRect().top - stream.getBoundingClientRect().top),
				};
			});
		const defaultMetrics = await measure();
		expect(defaultMetrics).toMatchObject({
			subFontSize: "11px",
			subLineHeight: "14px",
			streamPaddingTop: "10px",
			introPaddingTop: "0px",
			membersMarginTop: "18px",
			headingOffsetTop: 10,
		});
		await page.evaluate(() => document.querySelector(".gx-ch")?.classList.add("gx-ch-europa"));
		const europaMetrics = await measure();
		expect(europaMetrics).toMatchObject({
			subFontSize: "12px",
			streamPaddingTop: "20px",
			introPaddingTop: "8px",
			membersMarginTop: "0px",
			headingOffsetTop: 28,
		});
		expect(defaultMetrics.messageOffsetFromStream).toBe(europaMetrics.messageOffsetFromStream);
	});
}, 120_000);
