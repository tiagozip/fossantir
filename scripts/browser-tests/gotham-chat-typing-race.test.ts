import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("late fallback typing data from the old channel is ignored after switching", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((o) => o.path.endsWith(".js"));
	if (!bundle) throw new Error("Chat bundle missing");
	const js = await bundle.text();
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((o) => o.path.endsWith(".css"))?.text() ?? "");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const started = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const completed = Promise.withResolvers<void>();
		const rooms = [{ id: "room-a", name: "First", kind: "channel" }, { id: "room-b", name: "Second", kind: "channel" }];
		await page.routeWebSocket("**/gotham/ws/chat", () => {});
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
			if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
			if (url.pathname === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (url.pathname === "/gotham/api/v1/channels") return route.fulfill({ json: { data: rooms } });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "me", displayName: "Me" } });
			if (url.pathname === "/gotham/api/chat/typing" && url.searchParams.get("channel") === "room-a") {
				started.resolve();
				await release.promise;
				await route.fulfill({ json: { data: ["old-typer"] } }).catch(() => undefined);
				completed.resolve();
				return;
			}
			if (url.pathname === "/gotham/api/chat/typing") return route.fulfill({ json: { data: [] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await started.promise;
		await page.getByRole("button", { name: "Second", exact: true }).click();
		await page.waitForURL(/channel=room-b/);
		release.resolve();
		await completed.promise;
		await page.waitForTimeout(200);
		expect(await page.locator(".gx-ch-typing").count()).toBe(0);
		expect(new URL(page.url()).searchParams.get("channel")).toBe("room-b");
	} finally {
		await browser.close();
	}
}, 60_000);
