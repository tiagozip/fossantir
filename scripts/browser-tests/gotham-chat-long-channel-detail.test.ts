import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";
import { chatDetailFontCss } from "./chat-detail-fonts";

test("contains long channel details inside chat surfaces", async () => {
	const build = await Bun.build({
		entrypoints: [join(import.meta.dir, "../../web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	const script = build.outputs.find((asset) => asset.path.endsWith(".js"));
	const styles = build.outputs.find((asset) => asset.path.endsWith(".css"));
	if (!script || !styles) throw new Error("Missing Gotham assets");
	const blueprint = await Bun.file(join(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const fonts = await chatDetailFontCss();
	const label = "UnbrokenIdentifier".repeat(12);
	const room = { id: "general", name: label, topic: label, kind: "channel", private: true, members: ["alex"] };
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 480, height: 667 } });
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("http://localhost:8929/**", async (route) => {
			const { pathname } = new URL(route.request().url());
			if (pathname === "/workspace/gothamChatApp")
				return route.fulfill({
					contentType: "text/html",
					body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>',
				});
			if (pathname === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: await script.text() });
			if (pathname === "/chat.css") return route.fulfill({ contentType: "text/css", body: `${fonts}\n${blueprint}\n${await styles.text()}` });
			if (pathname === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [room] } });
			if (pathname === "/gotham/api/v1/messages") return route.fulfill({ json: { data: [] } });
			if (pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "alex", displayName: label, initials: "AX" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8929/workspace/gothamChatApp?channel=general");
		const panel = page.locator(".gx-ch-panel");
		if (!(await panel.isVisible())) await page.getByRole("button", { name: "Shared files", exact: true }).click();
		await panel.waitFor();
		for (const width of [320, 480, 1280]) {
			await page.setViewportSize({ width, height: 667 });
			expect(await page.locator(".gx-ch").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
			expect(await page.locator(".gx-ch-title-label").getAttribute("title")).toBe(label);
			expect(await page.locator(".gx-ch-title-label").textContent()).toBe(label);
			expect(await page.locator(".gx-ch-title-label").evaluate((title) => {
				const head = title.closest(".gx-ch-head");
				if (!head) throw new Error("Missing room header");
				return { clipped: title.scrollWidth > title.clientWidth, contained: title.getBoundingClientRect().right <= head.getBoundingClientRect().right, ellipsis: getComputedStyle(title).textOverflow };
			})).toEqual({ clipped: true, contained: true, ellipsis: "ellipsis" });
			expect(await panel.locator(".gx-ch-panel-head .gx-ch-muted").evaluate((subtitle) => {
				const head = subtitle.closest(".gx-ch-panel-head");
				if (!head) throw new Error("Missing panel header");
				return { clipped: subtitle.scrollWidth > subtitle.clientWidth, contained: subtitle.getBoundingClientRect().right <= head.getBoundingClientRect().right, ellipsis: getComputedStyle(subtitle).textOverflow };
			})).toEqual({ clipped: true, contained: true, ellipsis: "ellipsis" });
			const close = page.getByRole("button", { name: "Close panel", exact: true });
			expect(await close.isVisible()).toBe(true);
			expect(await close.evaluate((button) => {
				const pane = button.closest(".gx-ch-panel");
				if (!pane) throw new Error("Missing panel");
				return button.getBoundingClientRect().right <= pane.getBoundingClientRect().right;
			})).toBe(true);
			expect(await page.locator(".gx-ch-intro").evaluate((intro) => intro.scrollWidth - intro.clientWidth)).toBe(0);
		}
		await page.getByRole("button", { name: "Members", exact: true }).click();
		await panel.getByText("Topic", { exact: true }).waitFor();
		for (const width of [320, 480, 1280]) {
			await page.setViewportSize({ width, height: 667 });
			expect(await panel.locator(".gx-ch-panel-list").evaluate((list) => list.scrollWidth - list.clientWidth)).toBe(0);
			expect(await panel.locator(".gx-ch-panel-list > span").nth(1).textContent()).toBe(label);
		}
	} finally {
		await browser.close();
	}
});
