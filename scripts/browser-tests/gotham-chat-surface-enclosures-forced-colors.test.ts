import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("preserves mention, attachment chip, object card, and code enclosures in forced colors", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.route("**/gotham/api/v1/channels", (route) =>
			route.fulfill({
				json: {
					data: [{ id: "fixture-room", name: "General", kind: "channel", members: ["states", "alice"] }],
				},
			}),
		);
		await page.route("**/gotham/api/v1/messages", (route) =>
			route.fulfill({
				json: {
					data: [
						{
							id: "m1",
							channel: "fixture-room",
							author: "alice",
							text: "Ping @State reviewer and @Alice with `inline` at @Airport and https://example.com/brief :\n```sql\nselect 1;\n```",
							mentions: [
								{ type: "user", pk: "states", title: "State reviewer" },
								{ type: "user", pk: "alice", title: "Alice" },
								{ type: "airports", pk: "AAA", title: "Airport" },
							],
							createdAt: "2025-06-01T10:00:00Z",
						},
					],
				},
			}),
		);
		await page.route("**/gotham/api/chat/files**", (route) =>
			route.fulfill({ json: { id: "pending-1", name: "notes.txt", size: 12, type: "text/plain" } }),
		);
		await page.route("**/gotham/api/unfurl**", (route) =>
			route.fulfill({
				json: { data: { url: "https://example.com/brief", site: "example.com", title: "Brief", description: "Summary" } },
			}),
		);
		await page.goto("http://chat.test/workspace/gothamChatApp?channel=fixture-room");
		await page.locator(".gx-ch-user-mention").first().waitFor();
		await page.locator(".gx-ch-embed").first().waitFor();
		await page.locator("input[type='file']").setInputFiles({
			name: "notes.txt",
			mimeType: "text/plain",
			buffer: Buffer.from("hello world\n"),
		});
		await page.locator(".gx-ch-chip").waitFor();
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await page.evaluate(() => {
			const border = (sel: string) => {
				const el = document.querySelector(sel);
				if (!el) throw new Error(`Missing ${sel}`);
				const cs = getComputedStyle(el);
				return { width: cs.borderLeftWidth, style: cs.borderLeftStyle, color: cs.borderLeftColor };
			};
			return {
				peerMention: border(".gx-ch-user-mention:not(.gx-self)"),
				selfMention: border(".gx-ch-user-mention.gx-self"),
				chip: border(".gx-ch-chip"),
				card: border(".gx-ch-body .gx-ch-card"),
				code: border(".gx-ch-text code"),
				pre: border(".gx-ch-pre"),
				embed: (() => {
					const el = document.querySelector(".gx-ch-embed");
					if (!el) throw new Error("Missing .gx-ch-embed");
					const cs = getComputedStyle(el);
					return {
						top: cs.borderTopWidth,
						right: cs.borderRightWidth,
						bottom: cs.borderBottomWidth,
						left: cs.borderLeftWidth,
						style: cs.borderTopStyle,
					};
				})(),
			};
		});
		expect(forced.peerMention).toMatchObject({ width: "1px", style: "solid" });
		expect(forced.selfMention).toMatchObject({ width: "2px", style: "solid" });
		expect(forced.selfMention.width).not.toBe(forced.peerMention.width);
		expect(forced.chip).toMatchObject({ width: "1px", style: "solid" });
		expect(forced.card).toMatchObject({ width: "1px", style: "solid" });
		expect(forced.code).toMatchObject({ width: "1px", style: "solid" });
		expect(forced.pre).toMatchObject({ width: "1px", style: "solid" });
		expect(forced.embed).toEqual({ top: "1px", right: "1px", bottom: "1px", left: "3px", style: "solid" });
		await page.emulateMedia({ forcedColors: "none" });
		const normal = await page.evaluate(() =>
			[".gx-ch-user-mention:not(.gx-self)", ".gx-ch-user-mention.gx-self", ".gx-ch-chip", ".gx-ch-body .gx-ch-card", ".gx-ch-text code", ".gx-ch-pre"].map(
				(sel) => {
					const element = document.querySelector(sel);
					if (!element) throw new Error(`Missing ${sel}`);
					return getComputedStyle(element).borderLeftWidth;
				},
			),
		);
		expect(normal).toEqual(["0px", "0px", "0px", "0px", "0px", "0px"]);
		expect(await page.locator(".gx-ch-embed").first().evaluate((el) => {
			const cs = getComputedStyle(el);
			return { top: cs.borderTopWidth, right: cs.borderRightWidth, bottom: cs.borderBottomWidth, left: cs.borderLeftWidth };
		})).toEqual({ top: "0px", right: "0px", bottom: "0px", left: "3px" });
	});
}, 60_000);
