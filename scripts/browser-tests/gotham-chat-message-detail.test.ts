import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";
import { chatDetailFontCss } from "./chat-detail-fonts";

test("matches measured chat component dimensions", async () => {
	const build = await Bun.build({
		entrypoints: [join(import.meta.dir, "../../web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: {
			"process.env.NODE_ENV": '"production"',
			"import.meta.url": "document.baseURI",
		},
	});
	const script = build.outputs.find((asset) => asset.path.endsWith(".js"));
	const styles = build.outputs.find((asset) => asset.path.endsWith(".css"));
	if (!script || !styles) throw new Error("Missing Gotham assets");
	const blueprint = await Bun.file(join(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const fonts = await chatDetailFontCss();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1094, height: 667 } });
		const room = { id: "general", name: "General", kind: "channel", private: true };
		const idleRoom = { id: "metrics", name: "chat-metrics", kind: "channel" };
		const longFilename = `${"attachment-name-".repeat(30)}.csv`;
		const message = {
			id: "note",
			channel: room.id,
			text: "Thanks\n\nDo we have the cell dumps of the areas of concern yet?\n\nI'd like to check who from our knowledge base was around at that time.",
			author: "alex",
			createdAt: "2025-06-01T10:00:00Z",
			files: [{ id: "file", name: "Checkpoint Locations.csv", type: "text/csv", size: 704 }, { id: "long-file", name: longFilename, type: "text/csv", size: 1024 }, { id: "image", name: "wide.png", type: "image/png", size: 100 }],
		};
		await page.routeWebSocket("**/gotham/ws/chat", (socket) =>
			socket.send(JSON.stringify({ type: "ready" })),
		);
		await page.route("http://localhost:8929/**", async (route) => {
			const { pathname } = new URL(route.request().url());
			if (pathname === "/workspace/gothamChatApp")
				return route.fulfill({
					contentType: "text/html",
					body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>',
				});
			if (pathname === "/chat.js")
				return route.fulfill({ contentType: "text/javascript", body: await script.text() });
			if (pathname === "/chat.css")
				return route.fulfill({ contentType: "text/css", body: `${fonts}\n${blueprint}\n${await styles.text()}` });
			if (pathname === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [room, idleRoom] } });
			if (pathname === "/gotham/api/v1/messages") return route.fulfill({ json: { data: [message] } });
			if (pathname === "/gotham/api/chat/files/image") return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="200"></svg>' });
			if (pathname === "/gotham/api/users/me")
				return route.fulfill({ json: { id: "alex", initials: "AX", displayName: "Alex" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8929/workspace/gothamChatApp");
		expect(await page.evaluate(async () => {
			const faces = await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 13px source-sans-pro`)));
			return faces.every((loaded) => loaded.length > 0 && loaded.every((face) => face.status === "loaded"));
		})).toBe(true);
		const search = page.getByRole("textbox", { name: "Search channels" });
		expect(await search.evaluate((input) => {
			const style = getComputedStyle(input);
			return { height: style.height, fill: style.backgroundColor, inset: input.getBoundingClientRect().left };
		})).toEqual({ height: "26px", fill: "rgb(32, 40, 50)", inset: 8 });
		const searchIcon = page.locator(".gx-ch-search").filter({ has: search }).locator(".bp6-icon-search svg");
		expect(await searchIcon.evaluate((element) => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }))).toEqual({ width: 13, height: 13 });
		const channelsHeading = page.locator(".gx-ch-section").filter({ has: page.getByRole("button", { name: "Channels", exact: true }) });
		const headingStyle = () => channelsHeading.evaluate((section) => {
			const head = section.querySelector(".gx-ch-section-head");
			const toggle = section.querySelector(".gx-ch-section-toggle");
			const icons = toggle?.querySelectorAll(".bp6-icon");
			if (!head || !toggle || !icons || icons.length !== 2) throw new Error("Missing channel heading");
			const chevron = icons[0].querySelector("svg");
			const add = head.querySelector(".bp6-icon-plus svg");
			const text = toggle.querySelector(".bp6-button-text");
			if (!chevron || !add || !text) throw new Error("Missing channel heading controls");
			return {
				inset: getComputedStyle(head).paddingLeft,
				gap: getComputedStyle(text).gap,
				fontSize: getComputedStyle(toggle).fontSize,
				fontWeight: getComputedStyle(toggle).fontWeight,
				categoryIconVisible: icons[1].getClientRects().length > 0,
				chevronWidth: chevron.getBoundingClientRect().width,
				addWidth: add.getBoundingClientRect().width,
			};
		});
		expect(await headingStyle()).toEqual({ inset: "5px", gap: "6px", fontSize: "10px", fontWeight: "400", categoryIconVisible: false, chevronWidth: 12, addWidth: 12 });
		const channelRow = page.locator(".gx-ch-row").first();
		const rowStyle = await channelRow.evaluate((element) => {
			const bounds = element.getBoundingClientRect();
			const icon = element.querySelector("svg")?.getBoundingClientRect();
			const label = element.querySelector(".gx-ch-row-name")?.getBoundingClientRect();
			if (!icon || !label) throw new Error("Missing channel row");
			return { iconInset: icon.left - bounds.left, icon: [icon.width, icon.height], labelInset: label.left - bounds.left };
		});
		expect(rowStyle).toEqual({ iconInset: 32, icon: [14, 14], labelInset: 53 });
		expect(await channelRow.evaluate((element) => getComputedStyle(element).fontSize)).toBe("11px");
		const header = page.locator(".gx-ch-head");
		await header.getByText("General", { exact: true }).waitFor();
		const headerStyle = await header.evaluate((element) => {
			const title = element.querySelector(".gx-ch-title");
			const icon = title?.querySelector("svg");
			if (!title || !icon) throw new Error("Missing channel title");
			const style = getComputedStyle(title);
			const box = icon.getBoundingClientRect();
			return {
				inset: getComputedStyle(element).paddingLeft,
				gap: style.gap,
				fontSize: style.fontSize,
				icon: [box.width, box.height],
			};
		});
		expect(headerStyle).toEqual({ inset: "11px", gap: "2px", fontSize: "14px", icon: [12, 12] });
		const intro = page.locator(".gx-ch-intro");
		expect(await intro.evaluate((element) => {
			const heading = element.querySelector("h2");
			const body = element.querySelector("p");
			if (!heading || !body) throw new Error("Missing room introduction");
			return {
				heading: getComputedStyle(heading).fontSize,
				gap: getComputedStyle(heading).marginBottom,
				body: getComputedStyle(body).fontSize,
			};
		})).toEqual({ heading: "18px", gap: "10px", body: "12px" });
		const row = page.locator(".gx-ch-msg");
		await row.getByText(message.text, { exact: true }).waitFor();
		const geometry = await row.evaluate((element) => {
			const bounds = element.getBoundingClientRect();
			const avatar = element.querySelector(".gx-avatar")?.getBoundingClientRect();
			const body = element.querySelector(".gx-ch-text")?.getBoundingClientRect();
			if (!avatar || !body) throw new Error("Missing message details");
			return {
				avatarSize: [avatar.width, avatar.height],
				avatarInset: avatar.left - bounds.left,
				textInset: body.left - bounds.left,
			};
		});
		expect(geometry).toEqual({ avatarSize: [18, 18], avatarInset: 10, textInset: 35 });
		expect(await row.locator(".gx-ch-text").evaluate((body) => {
			const style = getComputedStyle(body);
			return { fontSize: style.fontSize, lineHeight: style.lineHeight, height: body.getBoundingClientRect().height };
		})).toEqual({ fontSize: "14px", lineHeight: "20px", height: 100 });
		const attachment = row.getByRole("link", { name: "Download Checkpoint Locations.csv (704 B)" });
		await page.evaluate(() => document.querySelector(".gx-ch")?.classList.add("gx-ch-europa"));
		expect(await headingStyle()).toMatchObject({ inset: "10px", fontSize: "13px", fontWeight: "600", categoryIconVisible: true, chevronWidth: 16, addWidth: 16 });
		expect(await search.evaluate((input) => {
			const style = getComputedStyle(input);
			return { height: style.height, fill: style.backgroundColor, inset: input.getBoundingClientRect().left, padding: style.paddingLeft };
		})).toEqual({ height: "34px", fill: "rgb(28, 29, 36)", inset: 16, padding: "32px" });
		expect(await searchIcon.evaluate((element) => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }))).toEqual({ width: 16, height: 16 });
		const europaChannelRow = page.locator(".gx-ch-row").filter({ hasText: "chat-metrics" });
		expect(await europaChannelRow.evaluate((element) => {
			const box = element.getBoundingClientRect();
			const icon = element.querySelector("svg")?.getBoundingClientRect();
			const label = element.querySelector(".gx-ch-row-name")?.getBoundingClientRect();
			if (!icon || !label) throw new Error("Missing Europa channel row");
			const style = getComputedStyle(element);
			return { iconInset: icon.left - box.left, labelInset: label.left - box.left, fontSize: style.fontSize, color: style.color };
		})).toEqual({ iconInset: 30, labelInset: 57, fontSize: "15px", color: "rgb(171, 179, 191)" });
		expect(await row.evaluate((element) => {
			const bounds = element.getBoundingClientRect();
			const avatar = element.querySelector(".gx-avatar")?.getBoundingClientRect();
			const body = element.querySelector(".gx-ch-text")?.getBoundingClientRect();
			if (!avatar || !body) throw new Error("Missing Europa message details");
			return { avatar: [avatar.width, avatar.height], avatarInset: avatar.left - bounds.left, textInset: body.left - bounds.left };
		})).toEqual({ avatar: [26, 26], avatarInset: 28, textInset: 64 });
		expect(await row.locator(".gx-ch-text").evaluate((body) => {
			const style = getComputedStyle(body);
			return { fontSize: style.fontSize, lineHeight: style.lineHeight, paddingTop: style.paddingTop };
		})).toEqual({ fontSize: "15px", lineHeight: "22px", paddingTop: "4px" });
		await page.evaluate(() => document.querySelector(".gx-ch")?.classList.remove("gx-ch-europa"));
		expect(await attachment.getAttribute("href")).toBe("/gotham/api/chat/files/file");
		expect(await attachment.getAttribute("download")).toBe("Checkpoint Locations.csv");
		const filesTitle = page.locator(".gx-ch-panel-title").getByText("Shared Files", { exact: true });
		if (!(await filesTitle.isVisible())) await page.getByRole("button", { name: "Shared files", exact: true }).click();
		expect(await filesTitle.evaluate((element) => getComputedStyle(element).fontSize)).toBe("12px");
		expect(await page.locator(".gx-ch-file").first().evaluate((file) => {
			const list = file.closest(".gx-ch-files-list");
			const link = file.querySelector("a");
			if (!list || !link) throw new Error("Missing file-list details");
			return { padding: getComputedStyle(list).padding, filePadding: getComputedStyle(file).padding, fontSize: getComputedStyle(link).fontSize };
		})).toEqual({ padding: "29px 15px 12px 9px", filePadding: "7px 4px", fontSize: "11px" });
		const closeIcon = page.getByRole("button", { name: "Close panel" }).locator("svg");
		expect(await closeIcon.evaluate((element) => {
			const box = element.getBoundingClientRect();
			return { size: [box.width, box.height], color: getComputedStyle(element).color };
		})).toEqual({ size: [12, 12], color: "rgb(171, 179, 191)" });
		expect(await page.getByRole("button", { name: "Close panel" }).evaluate((button) => {
			const box = button.getBoundingClientRect();
			const pane = button.closest(".gx-ch-panel")?.getBoundingClientRect();
			const glyph = button.querySelector("svg")?.getBoundingClientRect();
			if (!pane || !glyph) throw new Error("Missing pane close control");
			return { width: box.width, height: box.height, inside: box.left >= pane.left && box.right <= pane.right, glyphRightInset: pane.right - glyph.right, glyphCenterY: glyph.top + glyph.height / 2 - pane.top };
		})).toEqual({ width: 24, height: 24, inside: true, glyphRightInset: 2, glyphCenterY: 22 });
		expect(await attachment.evaluate((element) => {
			const style = getComputedStyle(element);
			const icon = element.querySelector("svg")?.getBoundingClientRect();
			return { fontSize: style.fontSize, gap: style.gap, icon: [icon?.width, icon?.height] };
		})).toEqual({ fontSize: "11px", gap: "2px", icon: [12, 12] });
		await page.setViewportSize({ width: 600, height: 800 });
		await page.goto("http://localhost:8929/workspace/gothamChatApp?appearance=europa");
		const europaRoot = page.locator(".gx-ch.gx-ch-europa");
		await europaRoot.waitFor();
		const idle = europaRoot.locator(".gx-ch-row").filter({ hasText: "chat-metrics" });
		const selected = europaRoot.locator(".gx-ch-row.gx-active");
		expect(await selected.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(211, 216, 222)");
		expect(await idle.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(171, 179, 191)");
		expect(await europaRoot.locator(".gx-ch-text").evaluate((element) => getComputedStyle(element).fontSize)).toBe("15px");
		expect(await idle.evaluate((element) => {
			const label = element.querySelector(".gx-ch-row-name");
			if (!label) throw new Error("Missing Europa row label");
			label.textContent = "long-channel-name-".repeat(100);
			const style = getComputedStyle(label);
			const bounds = label.getBoundingClientRect();
			return { clipped: label.scrollWidth > label.clientWidth, ellipsis: style.textOverflow, contained: bounds.right <= element.getBoundingClientRect().right };
		})).toEqual({ clipped: true, ellipsis: "ellipsis", contained: true });
		await page.goto("http://localhost:8929/workspace/gothamChatApp");
		await page.locator(".gx-ch-msg").waitFor();
		expect(await page.locator(".gx-ch.gx-ch-europa").count()).toBe(0);
		expect(await page.locator(".gx-ch-text").evaluate((element) => getComputedStyle(element).fontSize)).toBe("14px");
		if (!(await page.locator(".gx-ch-panel").isVisible())) await page.getByRole("button", { name: "Shared files", exact: true }).click();
		const uploader = page.locator(".gx-ch-file .gx-ch-muted").first();
		const longUploader = `Uploaded by ${"long-account-name".repeat(40)}`;
		await uploader.evaluate((element, text) => { element.textContent = text; }, longUploader);
		for (const width of [320, 480, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			expect(await uploader.textContent()).toBe(longUploader);
			expect(await uploader.evaluate((element) => {
				const row = element.closest(".gx-ch-file");
				if (!row) throw new Error("Missing file row");
				const range = document.createRange();
				range.selectNodeContents(element);
				return { contained: [...range.getClientRects()].every((rect) => rect.right <= row.getBoundingClientRect().right), overflow: row.scrollWidth - row.clientWidth };
			})).toEqual({ contained: true, overflow: 0 });
		}
		await page.getByRole("button", { name: "Close panel", exact: true }).click();
		await page.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
		for (const width of [320, 480, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			const picture = page.locator(".gx-ch-msg .gx-ch-image img[alt='wide.png']");
			await picture.waitFor();
			expect(await picture.evaluate((image) => {
				const body = image.closest(".gx-ch-body")?.getBoundingClientRect();
				if (!body) throw new Error("Missing image body");
				return { loaded: (image as HTMLImageElement).naturalWidth === 1000, contained: image.getBoundingClientRect().right <= body.right };
			})).toEqual({ loaded: true, contained: true });
			const longDownload = page.getByRole("link", { name: `Download ${longFilename} (1.0 KB)` });
			expect(await longDownload.getAttribute("download")).toBe(longFilename);
			expect(await longDownload.evaluate((element) => {
				const body = element.closest(".gx-ch-body")?.getBoundingClientRect();
				const label = element.querySelector(".gx-ch-download-label");
				const icon = element.querySelector("svg")?.getBoundingClientRect();
				if (!body || !label || !icon) throw new Error("Missing download details");
				const box = element.getBoundingClientRect();
				return { contained: box.right <= body.right, clipped: label.scrollWidth > label.clientWidth, ellipsis: getComputedStyle(label).textOverflow, iconWidth: icon.width };
			})).toEqual({ contained: true, clipped: true, ellipsis: "ellipsis", iconWidth: 12 });
		}
		await page.setViewportSize({ width: 1094, height: 667 });
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View" }).click();
		await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
		await page.getByRole("button", { name: "Expand sidebar", exact: true }).click();
		expect(await searchIcon.evaluate((element) => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }))).toEqual({ width: 16, height: 16 });
		expect(
			await page.locator(".gx-ch-search .bp6-icon-search svg").evaluateAll((elements) =>
				elements.length > 0 &&
				elements.every((element) => {
					const box = element.getBoundingClientRect();
					return box.width === 16 && box.height === 16;
				}),
			),
		).toBe(true);
		expect(await headingStyle()).toMatchObject({ inset: "17px", fontSize: "13px", fontWeight: "600", categoryIconVisible: true, chevronWidth: 16, addWidth: 16 });
		for (const width of [320, 480, 1094]) {
			await page.setViewportSize({ width, height: 800 });
			const multiDownload = page.locator(".gx-ch-multi-message").getByRole("link", { name: `Download ${longFilename} (1.0 KB)` });
			expect(await multiDownload.getAttribute("download")).toBe(longFilename);
			expect(await multiDownload.evaluate((element) => {
				const label = element.querySelector(".gx-ch-download-label");
				const body = element.closest(".gx-ch-multi-message")?.getBoundingClientRect();
				if (!label || !body) throw new Error("Missing multi-view download details");
				return { contained: element.getBoundingClientRect().right <= body.right, clipped: label.scrollWidth > label.clientWidth, ellipsis: getComputedStyle(label).textOverflow };
			})).toEqual({ contained: true, clipped: true, ellipsis: "ellipsis" });
		}
	} finally {
		await browser.close();
	}
});
