import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("fallback typing stays visible between polls and clears when the peer stops", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Chat bundle missing");
	const js = await bundle.text();
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? "");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.clock.install({ time: new Date("2024-01-01T00:00:00Z") });
		await page.clock.pauseAt(new Date("2024-01-01T00:00:01Z"));
		let polls = 0;
		const secondPoll = Promise.withResolvers<void>();
		const thirdPoll = Promise.withResolvers<void>();
		const peer = { id: "peer", displayName: "Alex Morgan", initials: "AM" };
		let push: ((event: unknown) => void) | undefined;
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => {
			push = (event) => socket.send(JSON.stringify(event));
		});
		await page.route("**/*", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
			if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "room", name: "General", kind: "channel" }] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "me", displayName: "Me" } });
			if (path === "/gotham/api/users/resolve") return route.fulfill({ json: { data: { peer } } });
			if (path === "/gotham/api/chat/typing") {
				polls++;
				if (polls === 2) secondPoll.resolve();
				if (polls === 3) thirdPoll.resolve();
				return route.fulfill({ json: { data: polls < 3 ? [peer.id] : [] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp?appearance=europa");
		const typing = page.locator(".gx-ch-typing");
		await typing.waitFor();
		expect(await typing.textContent()).toContain("is typing…");
		await page.clock.runFor(1200);
		expect(await typing.count()).toBe(1);
		expect(polls).toBe(1);
		await page.clock.runFor(1500);
		await secondPoll.promise;
		expect(await typing.count()).toBe(1);
		expect(polls).toBe(2);
		await page.clock.runFor(2500);
		await thirdPoll.promise;
		await typing.waitFor({ state: "hidden" });
		expect(polls).toBe(3);
		if (!push) throw new Error("Chat websocket did not connect");
		push({ type: "ready" });
		await page.clock.runFor(100);
		push({ type: "typing", channel: "room", user: "me", ms: 1500 });
		await page.clock.runFor(100);
		expect(await typing.count()).toBe(0);
		push({ type: "typing", channel: "room", user: peer.id, ms: 1500 });
		await typing.waitFor();
		expect(await typing.textContent()).toContain("is typing…");
		await page.clock.runFor(1000);
		expect(await typing.count()).toBe(1);
		await page.clock.runFor(1100);
		await typing.waitFor({ state: "hidden" });
		expect(polls).toBe(3);
	} finally {
		await browser.close();
	}
}, 60_000);
