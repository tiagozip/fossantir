import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

test("aligns direct message section copy, presence dot geometry, and forced-colors presence cues", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.route("**/gotham/api/v1/channels", (route) =>
			route.fulfill({
				json: {
					data: [
						{ id: "fixture-room", name: "General", kind: "channel", members: ["states", "alice"] },
						{ id: "dm-online", name: "Alice", kind: "dm", members: ["states", "alice"] },
						{ id: "dm-offline", name: "Bob", kind: "dm", members: ["states", "bob"] },
					],
				},
			}),
		);
		await page.route("**/gotham/api/users/resolve", (route) =>
			route.fulfill({
				json: {
					data: {
						alice: { id: "alice", displayName: "Alice Baker", initials: "AB" },
						bob: { id: "bob", displayName: "Bob Carter", initials: "BC" },
					},
				},
			}),
		);
		await page.route("**/gotham/api/presence", (route) =>
			route.fulfill({ json: { data: [{ id: "alice", displayName: "Alice Baker", initials: "AB" }] } }),
		);
		await page.goto("http://chat.test/workspace/gothamChatApp?channel=fixture-room");
		await page.locator(".gx-ch-row").first().waitFor();
		expect(await page.getByRole("button", { name: "Direct messages", exact: true }).count()).toBe(1);
		const onlineRow = page.locator(".gx-ch-row").filter({ hasText: "Alice Baker" });
		const offlineRow = page.locator(".gx-ch-row").filter({ hasText: "Bob Carter" });
		await onlineRow.locator(".gx-ch-presence.gx-online").waitFor();
		const defaultLayout = await page.evaluate(() => {
			const chLabel = document.querySelector(".gx-ch-row .gx-ch-row-name")?.getBoundingClientRect();
			const dmRows = [...document.querySelectorAll(".gx-ch-row")].filter((row) => row.querySelector(".gx-ch-presence"));
			const dot = dmRows[0]?.querySelector(".gx-ch-presence")?.getBoundingClientRect();
			const dmLabel = dmRows[0]?.querySelector(".gx-ch-row-name")?.getBoundingClientRect();
			const rowBox = dmRows[0]?.getBoundingClientRect();
			if (!chLabel || !dot || !dmLabel || !rowBox) throw new Error("Missing DM row geometry");
			return {
				dotInset: dot.left - rowBox.left,
				dotSize: [dot.width, dot.height],
				dmLabelInset: dmLabel.left - rowBox.left,
				channelLabelInset: chLabel.left - rowBox.left,
			};
		});
		expect(defaultLayout).toEqual({
			dotInset: 35,
			dotSize: [8, 8],
			dmLabelInset: 53,
			channelLabelInset: 53,
		});
		await page.emulateMedia({ forcedColors: "active" });
		const onlineStyle = await onlineRow.locator(".gx-ch-presence.gx-online").evaluate((el) => ({
			width: getComputedStyle(el).borderLeftWidth,
			style: getComputedStyle(el).borderLeftStyle,
			color: getComputedStyle(el).borderLeftColor,
		}));
		const offlineStyle = await offlineRow.locator(".gx-ch-presence").evaluate((el) => ({
			width: getComputedStyle(el).borderLeftWidth,
			style: getComputedStyle(el).borderLeftStyle,
			color: getComputedStyle(el).borderLeftColor,
		}));
		expect(onlineStyle).toMatchObject({ width: "4px", style: "solid" });
		expect(offlineStyle).toMatchObject({ width: "1px", style: "solid" });
		expect(onlineStyle.width).not.toBe(offlineStyle.width);
		await page.getByRole("button", { name: "Members", exact: true }).click();
		const memberDot = page.locator(".gx-ch-member .gx-ch-presence.gx-online");
		await memberDot.waitFor();
		expect(await memberDot.evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe("4px");
		await page.emulateMedia({ forcedColors: "none" });
		expect(await onlineRow.locator(".gx-ch-presence.gx-online").evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe("0px");
		expect(await offlineRow.locator(".gx-ch-presence").evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe("0px");
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
		await page.getByRole("button", { name: "Direct messages", exact: true }).waitFor();
		await page.goto("http://chat.test/workspace/gothamChatApp?channel=fixture-room&appearance=europa");
		await page.getByRole("button", { name: "Direct Messages", exact: true }).waitFor();
		const europaLayout = await page.evaluate(() => {
			const chRow = document.querySelector(".gx-ch-row");
			const chIcon = chRow?.querySelector("svg")?.getBoundingClientRect();
			const chLabel = chRow?.querySelector(".gx-ch-row-name")?.getBoundingClientRect();
			const dmRow = [...document.querySelectorAll(".gx-ch-row")].find((row) => row.querySelector(".gx-ch-presence"));
			const dot = dmRow?.querySelector(".gx-ch-presence")?.getBoundingClientRect();
			const dmLabel = dmRow?.querySelector(".gx-ch-row-name")?.getBoundingClientRect();
			const rowBox = dmRow?.getBoundingClientRect();
			if (!chIcon || !chLabel || !dot || !dmLabel || !rowBox) throw new Error("Missing Europa DM geometry");
			return {
				iconCenter: chIcon.left + chIcon.width / 2 - rowBox.left,
				dotCenter: dot.left + dot.width / 2 - rowBox.left,
				dmLabelInset: dmLabel.left - rowBox.left,
				channelLabelInset: chLabel.left - rowBox.left,
			};
		});
		expect(europaLayout).toEqual({
			iconCenter: 37,
			dotCenter: 37,
			dmLabelInset: 57,
			channelLabelInset: 57,
		});
	});
}, 120_000);
