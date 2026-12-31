import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const hoverCase = (title: string, names: string[]) => test(title, async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByRole("button", { name: "Channel actions" }).waitFor();
		await page.getByRole("textbox", { name: "Message" }).fill("draft");
		const tooltip = page.locator(".bp6-tooltip .bp6-popover-content");
		for (const name of names) {
			const button = page.getByRole("button", { name, exact: true }).last();
			await button.hover();
			await tooltip.filter({ hasText: name }).waitFor({ timeout: 5000 });
			expect(await tooltip.innerText()).toBe(name);
			await page.mouse.move(5, 790);
			await tooltip.waitFor({ state: "hidden" });
		}
		expect(await page.locator(".gx-ch-head > .bp6-button").count()).toBe(3);
		expect(await page.locator(".gx-ch-head > .bp6-popover-target > .bp6-button").count()).toBe(2);
	});
}, 180_000);

hoverCase("header icon buttons show their label on hover", ["Search messages", "Pinned messages", "Members", "Shared files", "Channel actions"]);
hoverCase("composer icon buttons show their label on hover", ["Attach a file", "Insert emoji", "Send"]);
hoverCase("sidebar and panel icon buttons show their label on hover", ["Collapse sidebar", "New channel", "New direct message", "Close panel"]);

test("tooltips stay out of the way of focus and open menus", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const actions = page.getByRole("button", { name: "Channel actions" });
		await actions.waitFor();
		await actions.focus();
		await page.waitForTimeout(700);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		await page.keyboard.press("Enter");
		await page.locator(".gx-ch-channel-menu-portal .bp6-menu").waitFor();
		expect(await actions.getAttribute("aria-expanded")).toBe("true");
		await actions.hover();
		await page.waitForTimeout(700);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		await page.keyboard.press("Escape");
		await page.locator(".gx-ch-channel-menu-portal .bp6-menu").waitFor({ state: "hidden" });
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Channel actions");
		const search = page.getByRole("button", { name: "Search messages", exact: true });
		await search.click();
		await page.getByRole("textbox", { name: "Search messages" }).waitFor();
		expect(await search.getAttribute("aria-pressed")).toBe("true");
		await page.keyboard.press("Escape");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Search messages");
	});
}, 180_000);

test("collapsed sidebar and multi-view remove buttons show their label on hover", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const tooltip = page.locator(".bp6-tooltip .bp6-popover-content");
		await page.getByRole("button", { name: "Collapse sidebar" }).click();
		const expand = page.getByRole("button", { name: "Expand sidebar" });
		await expand.hover();
		await tooltip.filter({ hasText: "Expand sidebar" }).waitFor({ timeout: 5000 });
		await expand.click();
		await page.getByRole("button", { name: "Collapse sidebar" }).waitFor();
		await page.mouse.move(5, 790);
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View" }).click();
		await page.getByRole("menuitem", { name: "Multi-view" }).click();
		const remove = page.getByRole("button", { name: "Remove General from multi-view" });
		await remove.hover();
		const removeTooltip = tooltip.filter({ hasText: "Remove General from multi-view" });
		await removeTooltip.waitFor({ timeout: 5000 });
		expect(await remove.getAttribute("data-multi-remove")).toBe("fixture-room");
		expect(await page.locator(".gx-ch-tooltip-portal").evaluate((element) => getComputedStyle(element).pointerEvents)).toBe("none");
		await page.getByRole("button", { name: "Exit multi-view" }).click();
		expect(await page.locator(".gx-ch-multi").count()).toBe(0);
	});
}, 180_000);

test("a sidebar channel name cut off by the row width keeps its full name as a title", async () => {
	const long = "Quarterly logistics coordination across every regional operations office";
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [{ id: "long-room", name: long, kind: "channel", members: ["states"], createdAt: "2025-01-01T00:00:00Z" }] } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const name = page.locator(".gx-ch-row-name").first();
		await name.waitFor();
		expect(await name.getAttribute("title")).toBe(long);
		expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
	});
}, 180_000);

test("cut-off download labels and the panel channel subtitle keep their full text as a title", async () => {
	const long = "Quarterly logistics coordination across every regional operations office";
	const file = "regional-operations-quarterly-logistics-coordination-summary-final.pdf";
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [{ id: "long-room", name: long, kind: "channel", members: ["states"], createdAt: "2025-01-01T00:00:00Z" }] } }));
		await page.route("**/gotham/api/v1/messages", (route) => route.fulfill({ json: { data: [{ id: "m1", channel: "long-room", text: "report", author: "states", createdAt: "2025-01-02T00:00:00Z", files: [{ id: "f1", name: file, size: 2048, type: "application/pdf" }] }] } }));
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const subtitle = page.locator(".gx-ch-panel-head .gx-ch-muted");
		await subtitle.waitFor();
		expect(await subtitle.getAttribute("title")).toBe(long);
		const label = page.locator(".gx-ch-msg .gx-ch-download-label").first();
		await label.waitFor();
		expect(await label.getAttribute("title")).toBe(`${file} (2.0 KB)`);
	});
}, 180_000);
