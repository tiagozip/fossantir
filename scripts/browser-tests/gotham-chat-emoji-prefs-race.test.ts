import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("late emoji preferences preserve category cursor and a chosen skin tone", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Chat bundle missing");
	const js = await bundle.text();
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? "");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const pending = Promise.withResolvers<void>();
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("**/*", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
			if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "room", name: "General", kind: "channel" }] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "me", displayName: "Me" } });
			if (path === "/gotham/api/users/me/prefs" && route.request().method() === "GET") {
				await pending.promise;
				return route.fulfill({ json: { emoji: { recent: ["😀", "😁", "😂"], skin: 0 } } });
			}
			if (path === "/gotham/api/users/me/prefs") return route.fulfill({ json: { emoji: { recent: [], skin: 4 } } });
			if (path === "/gotham/assets/emoji.json") return route.fulfill({ json: [["😀", "grinning face", 0, "happy"], ["😁", "beaming face", 0, "happy"], ["😂", "face with tears", 0, "happy"], ["🐻", "bear", 3, "animal"]] });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByRole("button", { name: "Close panel" }).click();
		await page.getByRole("button", { name: "Insert emoji" }).click();
		const picker = page.getByRole("dialog", { name: "Emoji picker" });
		await picker.getByRole("button", { name: "bear", exact: true }).waitFor();
		const tone = picker.getByRole("button", { name: "Skin tone 4", exact: true });
		await tone.click();
		const tab = picker.getByRole("tab", { name: "Animals and nature" });
		await tab.click();
		const search = picker.getByRole("textbox", { name: "Search emoji" });
		await search.focus();
		pending.resolve();
		await picker.getByRole("tab", { name: "Recently used" }).waitFor();
		expect(await tone.getAttribute("aria-pressed")).toBe("true");
		const activeBear = picker.getByRole("button", { name: "bear", exact: true }).and(picker.locator(".gx-active"));
		await activeBear.waitFor();
		expect(await activeBear.count()).toBe(1);
		await search.press("Enter");
		await picker.waitFor({ state: "hidden" });
		expect(await page.getByRole("textbox", { name: "Message", exact: true }).inputValue()).toContain("🐻");
	} finally {
		await browser.close();
	}
}, 60_000);
