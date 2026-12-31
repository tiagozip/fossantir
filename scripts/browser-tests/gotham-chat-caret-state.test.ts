import { expect, test } from "bun:test";
import { chromium } from "playwright";

const origin = "http://localhost:8930";

test("moving the caret away dismisses a stale mention and leaves text unchanged", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Could not build Chat");
	const js = await bundle.text();
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((o) => o.path.endsWith(".css"))?.text() ?? "");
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
			if (path === "/gotham/api/users") return route.fulfill({ json: { data: [{ id: "alice", username: "alice", displayName: "Alice", initials: "A" }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/gothamChatApp`);
		const input = page.getByRole("textbox", { name: "Message", exact: true });
		await input.fill("Hello @ali");
		const alice = page.getByRole("menuitem", { name: /Alice/ });
		await alice.waitFor();
		await input.press("Home");
		await alice.waitFor({ state: "hidden" });
		expect(await input.inputValue()).toBe("Hello @ali");
		expect(await input.evaluate((el) => el.selectionStart)).toBe(0);
		await input.press("End");
		await alice.waitFor();
		await input.press("Escape");
		await alice.waitFor({ state: "hidden" });
		expect(await input.inputValue()).toBe("Hello @ali");
		await input.press("Home");
		await input.press("End");
		await alice.waitFor();
		await input.press("Enter");
		expect(await input.inputValue()).toBe("Hello @Alice ");
		await alice.waitFor({ state: "hidden" });
		await page.waitForTimeout(200);
		expect(await alice.count()).toBe(0);
		await input.fill("Hi @ali there");
		await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7));
		await input.press("ArrowRight");
		await input.press("ArrowLeft");
		await alice.waitFor();
		await input.press("Enter");
		expect(await input.inputValue()).toBe("Hi @Alice there");
		await page.waitForTimeout(100);
		expect(await input.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(10);
		await input.type("!");
		expect(await input.inputValue()).toBe("Hi @Alice !there");
		await input.fill("Hi @alice there");
		await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(6, 6));
		await input.press("ArrowRight");
		await input.press("ArrowLeft");
		await alice.waitFor();
		await input.press("Enter");
		expect(await input.inputValue()).toBe("Hi @Alice there");
	} finally {
		await browser.close();
	}
}, 60_000);
