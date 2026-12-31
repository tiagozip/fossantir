import { expect, test } from "bun:test";
import { chromium } from "playwright";

const build = await Bun.build({
	entrypoints: ["web/gotham/main.tsx"],
	target: "browser",
	format: "iife",
	define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
});
const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
const css = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
const blueprint = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();
const fontFiles = ["63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23", "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11", "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"];
const fontBodies = new Map(await Promise.all(fontFiles.map(async (font) => [`${font}.woff2`, Buffer.from(await Bun.file(`bundles/frontend/${font}.woff2`).bytes())] as const)));
const faces = fontFiles.map((font, index) => `@font-face{font-family:source-sans-pro;font-weight:${[400, 600, 700][index]};src:url(/fonts/${font}.woff2)}`).join("");
const shell = `<!doctype html><html class="bp6-dark"><meta charset="utf-8"><style>${faces}</style><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>`;
const fontRoute = (path: string) => {
	const body = fontBodies.get(path.slice("/fonts/".length));
	return body ? { contentType: "font/woff2", body } : { status: 404 };
};

test("default channel rows follow the native thirty pixel spacing", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1094, height: 667 } });
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("http://localhost:8928/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: shell });
			if (path.startsWith("/fonts/")) return route.fulfill(fontRoute(path));
			if (path === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: `${blueprint}\n${css}` });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "public", name: "Public Update Channel", kind: "channel" }, { id: "private", name: "Private Update Channel", kind: "channel", private: true }] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "user", displayName: "User", initials: "U" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8928/workspace/gothamChatApp?channel=private");
		await page.locator(".gx-ch-row").first().waitFor();
		const search = page.getByRole("textbox", { name: "Search channels" });
		expect(await search.boundingBox()).toEqual({ x: 8, y: 113, width: 250.5, height: 26 });
		const outline = () => search.evaluate((input) => getComputedStyle(input).boxShadow);
		expect(await outline()).toBe("rgb(29, 38, 47) 0px 0px 0px 1px inset");
		await search.focus();
		expect(await outline()).not.toBe("rgb(29, 38, 47) 0px 0px 0px 1px inset");
		expect(await page.locator(".gx-ch-side-head").evaluate((head) => {
			const style = getComputedStyle(head);
			return [head.getBoundingClientRect().bottom, style.borderBottomWidth, style.borderBottomColor];
		})).toEqual([98, "1px", "rgb(30, 40, 51)"]);
		const rows = await page.locator(".gx-ch-row").evaluateAll((elements) => elements.map((element) => ({ y: element.getBoundingClientRect().y, height: element.getBoundingClientRect().height })));
		expect(rows).toEqual([{ y: 176, height: 30 }, { y: 206, height: 30 }]);
		await page.locator(".gx-ch-row").first().hover();
		expect((await page.locator(".gx-ch-row").first().boundingBox())?.height).toBe(30);
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {}, channelFavorites: ["public"] } }));
		await page.reload();
		const favorite = page.locator(".gx-ch-favorites .gx-ch-row");
		await favorite.waitFor();
		expect((await favorite.boundingBox())?.height).toBe(34);
		await favorite.hover();
		expect((await favorite.boundingBox())?.height).toBe(34);
		expect((await page.locator(".gx-ch-section:not(.gx-ch-favorites) .gx-ch-row").first().boundingBox())?.height).toBe(30);
	} finally {
		await browser.close();
	}
});

test("chat opens with a channel sidebar and shared files panel", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1094, height: 667 }, deviceScaleFactor: 0.75 });
		const posted: Record<string, unknown>[] = [];
		const now = new Date().toISOString();
		const yesterday = new Date(Date.now() - 86400000).toISOString();
		const messages = [{ id: "old", channel: "general", author: "user", text: "Yesterday update", createdAt: yesterday, updatedAt: yesterday }, { id: "today", channel: "general", author: "user", text: "Today update", createdAt: now, updatedAt: now }, { id: "today-later", channel: "general", author: "user", text: "Later update https://example.com/photo.png http://localhost:8928/workspace/slidesHomeApp?deck=example-deck", createdAt: now, updatedAt: now }, { id: "facilities-today", channel: "facilities", author: "user", text: "Facilities today", createdAt: now, updatedAt: now }];
		let visibleChannels = [{ id: "general", name: "General", kind: "channel" }, { id: "facilities", name: "Facilities", kind: "channel" }, { id: "logistics", name: "Logistics", kind: "channel" }, { id: "one", name: "Operations", kind: "channel" }, { id: "two", name: "Planning", kind: "channel" }, { id: "three", name: "Support", kind: "channel" }];
		const sockets: { send: (message: string) => void }[] = [];
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => {
			sockets.push(socket);
			socket.send(JSON.stringify({ type: "ready" }));
		});
		await page.route("http://localhost:8928/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: shell });
			if (path.startsWith("/fonts/")) return route.fulfill(fontRoute(path));
			if (path === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: `${blueprint}\n${css}` });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: visibleChannels } });
			if (path === "/gotham/api/v1/messages" && route.request().method() === "GET") return route.fulfill({ json: { data: messages } });
			if (path === "/gotham/api/v1/messages" && route.request().method() === "POST") {
				const body = route.request().postDataJSON();
				posted.push(body);
				return route.fulfill({ json: { ...body, id: "message-new", author: "user", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } });
			}
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "user", displayName: "User", initials: "U" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8928/workspace/gothamChatApp");
		expect(await page.evaluate(async () => (await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`)))).every((matches) => matches.some((face) => face.status === "loaded")))).toBe(true);
		await page.locator(".gx-ch-panel").waitFor();
		const sidebar = await page.locator(".gx-ch-side").boundingBox();
		const panel = await page.locator(".gx-ch-panel").boundingBox();
		expect(sidebar?.width).toBeCloseTo(271.5, 0);
		expect(Math.round(panel?.x ?? 0)).toBe(832);
		expect(await page.locator(".gx-ch-panel-title").innerText()).toBe("Shared Files");
		expect(sidebar?.y).toBe(52);
		const rows = await page.locator(".gx-ch-row").evaluateAll((elements) => elements.slice(0, 2).map((element) => ({ y: element.getBoundingClientRect().y, height: element.getBoundingClientRect().height })));
		expect(rows).toEqual([{ y: 176, height: 30 }, { y: 206, height: 30 }]);
		expect((await page.locator(".gx-ch-side-head").boundingBox())?.height).toBe(46);
		expect(await page.locator(".gx-ch-side-head").evaluate((element) => getComputedStyle(element).fontSize)).toBe("14px");
		expect((await page.locator(".gx-ch-head").boundingBox())?.height).toBe(46);
		expect((await page.getByRole("button", { name: "Search messages" }).boundingBox())?.width).toBe(20);
		expect((await page.locator(".gx-ch-panel-head").boundingBox())?.height).toBe(46);
		const field = await page.locator(".gx-ch-input textarea").first().boundingBox();
		expect(Math.round(field?.x ?? 0)).toBe(287);
		expect(Math.round((field?.x ?? 0) + (field?.width ?? 0))).toBe(820);
		expect(Math.round((field?.y ?? 0) + (field?.height ?? 0))).toBe(660);
		expect(await page.locator(".gx-ch-side").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(42, 52, 63)");
		await page.getByRole("button", { name: "Close panel" }).click();
		expect(await page.locator(".gx-ch-panel").count()).toBe(0);
		await page.getByRole("button", { name: "Shared files" }).click();
		expect(await page.locator(".gx-ch-panel").count()).toBe(1);
		await page.getByRole("button", { name: "Members", exact: true }).click();
		expect(await page.locator(".gx-ch-panel-title").innerText()).toBe("Details");
		expect(await page.locator(".gx-ch-panel").boundingBox()).toEqual(panel);
		await page.locator(".gx-ch-room").getByRole("button", { name: "Reply in thread" }).first().click({ force: true });
		expect(await page.locator(".gx-ch-panel-title").innerText()).toBe("Thread");
		expect(await page.locator(".gx-ch-thread").boundingBox()).toEqual(panel);
		expect((await page.locator(".gx-ch-thread .gx-ch-panel-head").boundingBox())?.height).toBe(46);
		await page.getByRole("button", { name: "Members", exact: true }).click();
		await page.setViewportSize({ width: 320, height: 500 });
		const narrowFrame = await page.locator(".gx-ch-main").evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
		const narrowPanel = await page.locator(".gx-ch-panel").boundingBox();
		expect(narrowFrame.scrollWidth).toBeLessThanOrEqual(narrowFrame.width);
		expect((narrowPanel?.x ?? 0) + (narrowPanel?.width ?? 0)).toBeLessThanOrEqual(320);
		const panelClose = await page.getByRole("button", { name: "Close panel" }).boundingBox();
		expect(panelClose?.x).toBeGreaterThanOrEqual(0);
		expect((panelClose?.x ?? 0) + (panelClose?.width ?? 0)).toBeLessThanOrEqual(320);
		await page.getByRole("button", { name: "Close panel" }).click();
		expect(await page.locator(".gx-ch-panel").count()).toBe(0);
		await page.setViewportSize({ width: 1094, height: 667 });
		await page.getByRole("button", { name: "Members", exact: true }).click();
		await page.getByRole("button", { name: "Collapse sidebar" }).click();
		expect(await page.locator(".gx-ch-side").count()).toBe(0);
		expect(await page.getByRole("button", { name: "Expand sidebar" }).isVisible()).toBe(true);
		await page.getByRole("button", { name: "Expand sidebar" }).click();
		expect(await page.locator(".gx-ch-side").count()).toBe(1);
		await page.setViewportSize({ width: 320, height: 500 });
		for (const [trigger, item] of [["Edit", "New channel"], ["Window", "Copy link"]]) {
			await page.locator(".gx-ch-menubar").getByRole("button", { name: trigger, exact: true }).click();
			const entry = page.locator(".bp6-popover-content .bp6-menu").getByText(item, { exact: true });
			await entry.waitFor();
			expect(await entry.isVisible()).toBe(true);
			const menuBox = await entry.locator("xpath=ancestor::ul[contains(@class,'bp6-menu')]").boundingBox();
			expect(menuBox?.x).toBeGreaterThanOrEqual(0);
			expect((menuBox?.x ?? 0) + (menuBox?.width ?? 0)).toBeLessThanOrEqual(320);
			await entry.locator("xpath=ancestor::*[@role='menuitem'][1]").press("Escape");
			await entry.waitFor({ state: "hidden" });
		}
		await page.setViewportSize({ width: 1094, height: 667 });
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		const viewMenu = page.locator(".bp6-popover-content").filter({ hasText: "Hide sidebar" });
		await viewMenu.waitFor();
		expect(await viewMenu.getByText("Hide sidebar").isVisible()).toBe(true);
		expect(await viewMenu.getByText("Shared files").isVisible()).toBe(true);
		expect(await viewMenu.getByText("Channel details").isVisible()).toBe(true);
		await viewMenu.getByText("Multi-view", { exact: true }).click();
		await page.locator(".gx-ch-multi").waitFor();
		expect(await page.locator(".gx-ch-multi-room").count()).toBe(3);
		expect(await page.locator(".gx-ch-menubar").isVisible()).toBe(false);
		expect(await page.locator(".gx-ch-side").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(32, 37, 44)");
		expect((await page.locator(".gx-ch-multi-toolbar").boundingBox())?.y).toBe(32);
		expect(await page.locator(".gx-ch-panel").count()).toBe(0);
		expect(await page.locator(".gx-ch-multi-toolbar").innerText()).toContain("Displaying 3 channels");
		await page.setViewportSize({ width: 1604, height: 822 });
		expect(await page.evaluate(() => window.devicePixelRatio)).toBe(0.75);
		const nativeScreenshot = await page.screenshot({ clip: { x: 0, y: 0, width: 1604, height: 616 / 0.75 } });
		expect(nativeScreenshot.readUInt32BE(16)).toBe(1203);
		expect(nativeScreenshot.readUInt32BE(20)).toBe(616);
		const toolbar = page.locator(".gx-ch-multi-toolbar");
		const toolbarBox = await toolbar.boundingBox();
		expect(toolbarBox).toMatchObject({ x: 261, y: 32, height: 50 });
		if (!toolbarBox) throw new Error("Multi-view toolbar is not visible");
		expect(Math.round(toolbarBox.x * 0.75)).toBe(196);
		expect(Math.round((toolbarBox.y + toolbarBox.height) * 0.75)).toBe(62);
		await page.mouse.move(1000, 400);
		const toggle = toolbar.getByRole("button", { name: "Hide channel sidebar" });
		const toggleBox = await toggle.boundingBox();
		const toggleIcon = await toggle.locator(".bp6-icon").boundingBox();
		if (!toggleBox || !toggleIcon) throw new Error("Multi-view sidebar toggle is not visible");
		expect(toggleBox.height).toBe(30);
		expect(toggleIcon.x).toBeGreaterThanOrEqual(toggleBox.x);
		expect(toggleIcon.x + toggleIcon.width).toBeLessThanOrEqual(toggleBox.x + toggleBox.width);
		expect(toggleIcon.x + toggleIcon.width / 2).toBe(toggleBox.x + toggleBox.width / 2);
		expect(await toggle.locator(".bp6-icon svg").evaluate((element) => getComputedStyle(element).color)).toBe("rgb(169, 177, 189)");
		expect(await page.locator(".gx-ch-side").evaluate((element) => getComputedStyle(element).borderRightColor)).toBe("rgb(52, 56, 66)");
		const heading = await toolbar.locator("strong").boundingBox();
		const count = await toolbar.getByText("Displaying 3 channels").boundingBox();
		expect(count?.y).toBe((heading?.y ?? 0) + (heading?.height ?? 0));
		await toolbar.getByRole("button", { name: "Hide channel sidebar" }).click();
		expect(await toolbar.getByRole("button", { name: "Expand sidebar" }).getAttribute("aria-expanded")).toBe("false");
		await toolbar.getByRole("button", { name: "Expand sidebar" }).click();
		expect(await toolbar.boundingBox()).toMatchObject({ x: 261 });
		await page.setViewportSize({ width: 1094, height: 667 });
		const generalRoom = page.locator(".gx-ch-multi-room").filter({ has: page.locator(".gx-ch-multi-room-head strong", { hasText: "General" }) });
		expect(await generalRoom.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(26, 28, 34)");
		expect(await generalRoom.locator(".gx-ch-multi-room-head").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(32, 37, 44)");
		expect(await page.locator(".gx-ch-multi-toolbar").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(32, 37, 44)");
		expect(await generalRoom.locator(".gx-ch-day").count()).toBe(2);
		expect(await generalRoom.locator(".gx-ch-day").last().innerText()).toBe("Today");
		expect(await generalRoom.locator(".gx-ch-multi-message").count()).toBe(3);
		expect(await generalRoom.locator(".gx-ch-multi-message a.gx-ch-image img").getAttribute("src")).toBe("https://example.com/photo.png");
		expect(await generalRoom.locator("a.gx-ch-embed-app").getAttribute("href")).toBe("http://localhost:8928/workspace/slidesHomeApp?deck=example-deck");
		expect(await page.locator(".gx-ch-multi-room").filter({ has: page.locator(".gx-ch-multi-room-head strong", { hasText: "Facilities" }) }).locator("a.gx-ch-image").count()).toBe(0);
		const facilitiesColumn = page.locator(".gx-ch-multi-room").filter({ has: page.locator(".gx-ch-multi-room-head strong", { hasText: "Facilities" }) });
		expect(await facilitiesColumn.locator(".gx-ch-day").allInnerTexts()).toEqual(["Today"]);
		await page.setViewportSize({ width: 600, height: 500 });
		const strip = page.locator(".gx-ch-multi-columns");
		const stripSizes = await strip.evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
		expect(stripSizes.scrollWidth).toBeGreaterThan(stripSizes.width);
		for (const width of [600, 480, 320]) {
			await page.setViewportSize({ width, height: 500 });
			const exit = await page.getByRole("button", { name: "Exit multi-view" }).boundingBox();
			expect(exit).not.toBeNull();
			expect((exit?.x ?? 0) + (exit?.width ?? 0)).toBeLessThanOrEqual(width);
		}
		await page.setViewportSize({ width: 1094, height: 667 });
		const search = page.getByPlaceholder("Search joined channels...");
		expect((await page.getByPlaceholder("Search Chat").boundingBox())?.y).toBe(42);
		expect((await search.boundingBox())?.y).toBe(88.5);
		await search.fill("facil");
		expect(await page.locator(".gx-ch-row-name").allInnerTexts()).toEqual(["Facilities"]);
		await search.fill("");
		await page.locator(".gx-ch-multi-search").getByRole("button", { name: "New channel" }).click();
		await page.getByPlaceholder("Channel name").press("Escape");
		await toolbar.getByRole("button", { name: "Hide channel sidebar" }).click();
		expect(await page.locator(".gx-ch-side").count()).toBe(0);
		await page.getByRole("button", { name: "Expand sidebar" }).click();
		expect(await page.locator(".gx-ch-side").count()).toBe(1);
		await page.getByRole("button", { name: "Remove Facilities from multi-view" }).click();
		expect(await page.locator(".gx-ch-multi-room").count()).toBe(2);
		const facilitiesRow = page.locator(".gx-ch-row").filter({ hasText: "Facilities" });
		expect((await facilitiesRow.locator(".gx-ch-row-icon svg").boundingBox())?.width).toBe(14);
		await facilitiesRow.focus();
		await facilitiesRow.press("Space");
		expect(await page.locator(".gx-ch-multi-room").count()).toBe(3);
		expect(await page.locator(".gx-ch-row[aria-pressed=true]").count()).toBe(3);
		await page.getByRole("button", { name: /Show 1 more/ }).click();
		for (const name of ["Operations", "Planning", "Support"]) await page.locator(".gx-ch-row").filter({ hasText: name }).click();
		expect(await page.locator(".gx-ch-multi-room").count()).toBe(6);
		const wideStrip = await strip.evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
		expect(wideStrip.scrollWidth).toBeGreaterThan(wideStrip.width);
		for (const name of ["Operations", "Planning", "Support"]) await page.getByRole("button", { name: `Remove ${name} from multi-view` }).click();
		const room = page.locator(".gx-ch-multi-room").filter({ has: page.locator(".gx-ch-multi-room-head strong", { hasText: "Facilities" }) });
		await room.getByRole("textbox", { name: "Message", exact: true }).fill("Facilities update");
		await room.getByRole("textbox", { name: "Message", exact: true }).press("Enter");
		await room.getByText("Facilities update", { exact: true }).waitFor();
		expect(posted[0]).toMatchObject({ channel: "facilities", text: "Facilities update" });
		sockets[0].send(JSON.stringify({ type: "channel-removed", id: "facilities" }));
		await page.locator(".gx-ch-multi-toolbar").getByText("Displaying 2 channels").waitFor();
		expect(await page.locator(".gx-ch-multi-room").count()).toBe(2);
		visibleChannels = visibleChannels.filter((channel) => channel.id !== "logistics");
		sockets[0].send(JSON.stringify({ type: "ready" }));
		await page.locator(".gx-ch-multi-toolbar").getByText("Displaying 1 channel", { exact: true }).waitFor();
		expect(await page.locator(".gx-ch-multi-room").count()).toBe(1);
		await page.getByRole("button", { name: "Exit multi-view" }).click();
		expect(await page.locator(".gx-ch-multi").count()).toBe(0);
		expect(await page.locator(".gx-ch-menubar").isVisible()).toBe(true);
		expect(await page.locator(".gx-ch-panel-title").innerText()).toBe("Details");
	} finally {
		await browser.close();
	}
});

test("Europa appearance keeps its frame scoped and route stable", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1662, height: 952 } });
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("http://localhost:8928/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: shell });
			if (path.startsWith("/fonts/")) return route.fulfill(fontRoute(path));
			if (path === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: `${blueprint}\n${css}` });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "paraguay", name: "paraguay-investigation", kind: "channel" }, { id: "general", name: "general", kind: "channel" }] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "user", displayName: "User", initials: "U" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8928/workspace/gothamChatApp?appearance=europa");
		expect(await page.evaluate(async () => (await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`)))).every((matches) => matches.some((face) => face.status === "loaded")))).toBe(true);
		await page.locator(".gx-ch-europa").waitFor();
		expect(await page.locator(".gx-ch-panel").count()).toBe(0);
		expect((await page.locator(".gx-ch-side").boundingBox())?.width).toBe(274);
		expect(await page.locator(".gx-ch-side-head").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(36, 40, 48)");
		expect(await page.getByRole("textbox", { name: "Search channels", exact: true }).boundingBox()).toEqual({ x: 16, y: 104, width: 243, height: 33 });
		const rows = page.locator(".gx-ch-side .gx-ch-row");
		const first = await rows.nth(0).boundingBox();
		const second = await rows.nth(1).boundingBox();
		if (!first || !second) throw new Error("Europa channel rows are not visible");
		expect([first.height, second.height, second.y - first.y]).toEqual([40, 40, 40]);
		await rows.first().hover();
		expect((await rows.first().boundingBox())?.height).toBe(40);
		expect((await page.locator(".gx-ch-head").boundingBox())?.height).toBe(46);
		expect(await page.locator(".gx-ch-head").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(22, 23, 28)");
		expect(await page.locator(".gx-ch-room").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(16, 17, 22)");
		const field = page.locator(".gx-ch-room > .gx-ch-composer textarea");
		expect(await field.boundingBox()).toMatchObject({ x: 296, y: 893, width: 1345, height: 47 });
		expect(await field.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(16, 17, 22)");
		for (const width of [480, 320]) {
			await page.setViewportSize({ width, height: 600 });
			const main = await page.locator(".gx-ch-main").evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
			expect(main.scrollWidth).toBeLessThanOrEqual(main.width);
			for (const name of ["Members", "Shared files", "Channel actions"]) {
				const box = await page.getByRole("button", { name, exact: true }).boundingBox();
				expect(box).not.toBeNull();
				expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
			}
		}
		await page.setViewportSize({ width: 1662, height: 952 });
		expect(page.url()).toContain("appearance=europa");
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.locator(".bp6-popover-content").getByText("Shared files", { exact: true }).click();
		expect(await page.locator(".gx-ch-panel-title").innerText()).toBe("Shared Files");
		expect(page.url()).toContain("appearance=europa");
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
		await page.locator(".gx-ch-multi").waitFor();
		expect(await page.locator(".gx-ch-europa").count()).toBe(0);
		expect(await page.locator(".gx-ch-multi-room").count()).toBe(2);
		expect((await rows.first().boundingBox())?.height).toBe(34);
		await page.getByRole("button", { name: "Exit multi-view" }).click();
		expect(await page.locator(".gx-ch-europa").count()).toBe(1);
		expect((await rows.first().boundingBox())?.height).toBe(40);
	} finally {
		await browser.close();
	}
});
