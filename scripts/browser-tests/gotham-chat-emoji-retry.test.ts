import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("emoji picker retries a failed load without closing the composer", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Chat bundle missing");
	const js = await bundle.text();
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? "");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const pending = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let attempts = 0;
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("**/*", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
			if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "room", name: "General", kind: "channel" }] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "me", displayName: "Me" } });
			if (path === "/gotham/assets/emoji.json") {
				attempts++;
				if (attempts === 1) return route.fulfill({ status: 503, json: [] });
				pending.resolve();
				await release.promise;
				return route.fulfill({ json: [["😀", "grinning face", 0, "happy"]] });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		const input = page.getByRole("textbox", { name: "Message", exact: true });
		await input.fill("Draft");
		await page.getByRole("button", { name: "Insert emoji" }).click();
		const picker = page.getByRole("dialog", { name: "Emoji picker" });
		await picker.getByText("Emoji failed to load").waitFor();
		const retry = picker.getByRole("button", { name: "Try again" });
		await retry.focus();
		await retry.press("Enter");
		await pending.promise;
		expect(attempts).toBe(2);
		expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
		expect(await picker.isVisible()).toBe(true);
		expect(await input.inputValue()).toBe("Draft");
		release.resolve();
		const emoji = picker.getByRole("button", { name: "grinning face" });
		await emoji.waitFor();
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Search emoji");
		expect(await picker.getByText("Emoji failed to load").count()).toBe(0);
		await emoji.click();
		expect(await input.inputValue()).toBe("Draft😀");
	} finally {
		await browser.close();
	}
}, 60_000);
