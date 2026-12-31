import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("closing message search returns keyboard focus to its trigger", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Chat bundle missing");
	const js = await bundle.text();
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? "");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("**/*", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
			if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "room", name: "General", kind: "channel" }] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "me", displayName: "Me" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const trigger = page.getByRole("button", { name: "Search messages" });
		await trigger.click();
		const input = page.getByRole("textbox", { name: "Search messages" });
		await input.waitFor();
		expect(await input.evaluate((el) => el === document.activeElement)).toBe(true);
		await input.fill("missing");
		await page.getByText("No matching messages", { exact: true }).waitFor();
		await input.press("Escape");
		await input.waitFor({ state: "hidden" });
		expect(await trigger.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await trigger.getAttribute("aria-pressed")).toBe("false");
		await trigger.press("Enter");
		expect(await input.evaluate((el) => el === document.activeElement)).toBe(true);
		await input.press("Escape");
		const pins = page.getByRole("button", { name: "Pinned messages" });
		await pins.focus();
		await pins.press("Enter");
		const empty = page.getByText("Nothing is pinned in this channel.", { exact: true });
		await empty.waitFor();
		await empty.locator("xpath=ancestor::*[contains(@class, 'bp6-popover-enter-done')]").waitFor();
		await page.keyboard.press("Escape");
		await empty.waitFor({ state: "hidden", timeout: 3000 });
		expect(await pins.evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
	}
}, 60_000);
