import { expect, test } from "bun:test";
import { chromium } from "playwright";

const origin = "http://localhost:8930";
const room = { id: "room", name: "General", kind: "channel", members: ["me"], createdAt: "2025-01-01T00:00:00Z" };
const message = { id: "m1", channel: room.id, author: "me", text: "Prior message", createdAt: "2025-01-02T10:00:00Z" };

test("composition keys do not send, dismiss or escape chat state", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Chat bundle missing");
	const js = await bundle.text();
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? "");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		let posts = 0;
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("**/*", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
			if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [room] } });
			if (path === "/gotham/api/v1/messages") {
				if (route.request().method() === "POST") {
					posts++;
					return route.fulfill({ json: { ...message, id: `sent-${posts}`, text: "composing" } });
				}
				return route.fulfill({ json: { data: [message] } });
			}
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "me", displayName: "Me" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/gothamChatApp`);
		const input = page.getByRole("textbox", { name: "Message", exact: true });
		await input.waitFor();
		await input.fill("composing");
		await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
		await page.waitForTimeout(200);
		expect(posts).toBe(0);
		expect(await input.inputValue()).toBe("composing");
		await input.dispatchEvent("keydown", { key: "Escape", isComposing: true });
		expect(await input.inputValue()).toBe("composing");
		await input.fill("");
		await input.dispatchEvent("keydown", { key: "ArrowUp", isComposing: true });
		await page.waitForTimeout(200);
		expect(await page.getByRole("textbox", { name: "Edit message" }).count()).toBe(0);
		await input.press("ArrowUp");
		await page.getByRole("textbox", { name: "Edit message" }).waitFor();
		await page.keyboard.press("Escape");
		const search = page.getByRole("button", { name: "Search messages" });
		await search.click();
		const field = page.getByRole("textbox", { name: "Search messages" });
		await field.fill("prior");
		await field.dispatchEvent("keydown", { key: "Escape", isComposing: true });
		await page.waitForTimeout(200);
		expect(await field.count()).toBe(1);
		expect(await field.inputValue()).toBe("prior");
		await field.press("Escape");
		await field.waitFor({ state: "hidden" });
		expect(posts).toBe(0);
	} finally {
		await browser.close();
	}
}, 60_000);
