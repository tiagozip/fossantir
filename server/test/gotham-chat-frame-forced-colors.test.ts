import { expect, test } from "bun:test";
import { chromium } from "playwright";

const build = await Bun.build({
	entrypoints: ["web/gotham/main.tsx"],
	target: "browser",
	format: "iife",
	define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
});
if (!build.success) throw new AggregateError(build.logs, "Gotham build failed");
const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
const css = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
const blueprint = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();

test("chat frame dividers and inputs keep visible borders in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1094, height: 667 }, forcedColors: "active" });
		const page = await context.newPage();
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("http://chat.test/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp")
				return route.fulfill({
					contentType: "text/html",
					body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>',
				});
			if (path === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: `${blueprint}\n${css}` });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "general", name: "General", kind: "channel" }] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "user", displayName: "User", initials: "U" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://chat.test/workspace/gothamChatApp");
		await page.locator(".gx-ch-panel").waitFor();
		await page.getByRole("button", { name: "Search messages" }).click();
		await page.locator(".gx-ch-filter input").waitFor();
		const borders = await page.evaluate(() => {
			const box = (selector: string) => {
				const element = document.querySelector(selector);
				if (!element) throw new Error(`Missing ${selector}`);
				const style = getComputedStyle(element);
				return { top: style.borderTopWidth, right: style.borderRightWidth, bottom: style.borderBottomWidth, left: style.borderLeftWidth };
			};
			return {
				menubar: box(".gx-ch-menubar").bottom,
				sidebar: box(".gx-ch-side").right,
				sideHead: box(".gx-ch-side-head").bottom,
				roomHead: box(".gx-ch-head").bottom,
				panel: box(".gx-ch-panel").left,
				panelHead: box(".gx-ch-panel-head").bottom,
				search: box(".gx-ch-search input"),
				filter: box(".gx-ch-filter input"),
				composer: box(".gx-ch-input textarea"),
			};
		});
		expect(borders.menubar).toBe("1px");
		expect(borders.sidebar).toBe("1px");
		expect(borders.sideHead).toBe("1px");
		expect(borders.roomHead).toBe("1px");
		expect(borders.panel).toBe("1px");
		expect(borders.panelHead).toBe("1px");
		const allOne = { top: "1px", right: "1px", bottom: "1px", left: "1px" };
		expect(borders.search).toEqual(allOne);
		expect(borders.filter).toEqual(allOne);
		expect(borders.composer).toEqual(allOne);
		const search = page.locator(".gx-ch-search input");
		const idleColor = await search.evaluate((element) => getComputedStyle(element).borderTopColor);
		await search.focus();
		const focusColor = await search.evaluate((element) => getComputedStyle(element).borderTopColor);
		expect(focusColor).not.toBe(idleColor);
		await page.evaluate(() => {
			const room = document.querySelector(".gx-ch-room");
			if (!room) throw new Error("Room missing");
			const dataTransfer = new DataTransfer();
			dataTransfer.setData("text/uri-list", `${location.origin}/workspace/slidesHomeApp?deck=example`);
			room.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
		});
		const share = page.locator(".gx-ch-share");
		await share.waitFor();
		const shareBorders = await page.evaluate(() => {
			const box = (selector: string) => {
				const element = document.querySelector(selector);
				if (!element) throw new Error(`Missing ${selector}`);
				const style = getComputedStyle(element);
				return { top: style.borderTopWidth, right: style.borderRightWidth, bottom: style.borderBottomWidth, left: style.borderLeftWidth };
			};
			return {
				dialog: box(".gx-ch-share"),
				headerBottom: box(".gx-ch-share .bp6-dialog-header").bottom,
				textarea: box(".gx-ch-share textarea.bp6-input"),
			};
		});
		expect(shareBorders.dialog).toEqual(allOne);
		expect(shareBorders.headerBottom).toBe("1px");
		expect(shareBorders.textarea).toEqual(allOne);
		await page.goto("http://chat.test/workspace/gothamChatApp?appearance=europa");
		await page.locator(".gx-ch-europa").waitFor();
		const europaBorders = await page.evaluate(() => {
			const box = (selector: string) => {
				const element = document.querySelector(selector);
				if (!element) throw new Error(`Missing ${selector}`);
				const style = getComputedStyle(element);
				return { top: style.borderTopWidth, right: style.borderRightWidth, bottom: style.borderBottomWidth, left: style.borderLeftWidth };
			};
			return {
				menubar: box(".gx-ch-menubar").bottom,
				sidebar: box(".gx-ch-side").right,
				sideHead: box(".gx-ch-side-head").bottom,
				roomHead: box(".gx-ch-head").bottom,
				search: box(".gx-ch-search input"),
				composer: box(".gx-ch-input textarea"),
			};
		});
		expect(europaBorders.menubar).toBe("1px");
		expect(europaBorders.sidebar).toBe("1px");
		expect(europaBorders.sideHead).toBe("1px");
		expect(europaBorders.roomHead).toBe("1px");
		expect(europaBorders.search).toEqual(allOne);
		expect(europaBorders.composer).toEqual(allOne);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const colors = await page.locator(".gx-ch-side-head").evaluate((element) => {
				const style = getComputedStyle(element);
				return { width: style.borderBottomWidth, border: style.borderBottomColor, background: style.backgroundColor };
			});
			expect(colors.width).toBe("1px");
			expect(colors.border).not.toBe(colors.background);
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect(await page.locator(".gx-ch-side-head").evaluate((element) => getComputedStyle(element).borderBottomWidth)).toBe("0px");
		await page.emulateMedia({ forcedColors: "active" });
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
		await page.locator(".gx-ch-multi").waitFor();
		const multiBorders = await page.evaluate(() => {
			const box = (selector: string) => {
				const element = document.querySelector(selector);
				if (!element) throw new Error(`Missing ${selector}`);
				const style = getComputedStyle(element);
				return { top: style.borderTopWidth, right: style.borderRightWidth, bottom: style.borderBottomWidth, left: style.borderLeftWidth };
			};
			return {
				toolbar: box(".gx-ch-multi-toolbar").bottom,
				toggle: box(".gx-ch-multi-toggle"),
				chatSearch: box(".gx-ch-chat-search").bottom,
				chatSearchInput: box(".gx-ch-chat-search input"),
				multiSearchInput: box(".gx-ch-multi-search input"),
				roomHead: box(".gx-ch-multi-room-head").bottom,
				roomComposer: box(".gx-ch-multi-room textarea.bp6-input"),
			};
		});
		expect(multiBorders.toolbar).toBe("1px");
		expect(multiBorders.toggle).toEqual(allOne);
		expect(multiBorders.chatSearch).toBe("1px");
		expect(multiBorders.chatSearchInput).toEqual(allOne);
		expect(multiBorders.multiSearchInput).toEqual(allOne);
		expect(multiBorders.roomHead).toBe("1px");
		expect(multiBorders.roomComposer).toEqual(allOne);
	} finally {
		await browser.close();
	}
});
