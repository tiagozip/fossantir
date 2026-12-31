import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("message loading failure stays distinct from an empty channel and retries", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Chat bundle missing");
	const js = await bundle.text();
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? "");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			window.addEventListener("gotham:inbox", (event) => event.stopImmediatePropagation());
		});
		const initial = Promise.withResolvers<void>();
		const retry = Promise.withResolvers<void>();
		const rejectedRetry = Promise.withResolvers<void>();
		const focusedRetry = Promise.withResolvers<void>();
		let focusedRetryStarted = false;
		let rejectRetry = true;
		const ready = Promise.withResolvers<void>();
		const mountRequests = Promise.withResolvers<void>();
		const readyRequest = Promise.withResolvers<void>();
		let pushReady: (() => void) | undefined;
		let requests = 0;
		let retrying = false;
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => {
			pushReady = () => socket.send(JSON.stringify({ type: "ready" }));
			ready.resolve();
		});
		await page.route("**/*", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
			if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "room", name: "General", kind: "channel" }, { id: "other", name: "Project", kind: "channel" }] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "me", displayName: "Me" } });
			if (path === "/gotham/api/v1/messages") {
				requests++;
				if (requests === 2) mountRequests.resolve();
				if (requests === 3) readyRequest.resolve();
				if (!retrying) {
					await initial.promise;
					return route.fulfill({ status: 503, json: { error: "Unavailable" } });
				}
				if (rejectRetry) {
					if (!focusedRetryStarted) focusedRetryStarted = true;
					else {
						await focusedRetry.promise;
						return route.fulfill({ status: 503, json: { error: "Moved focus" } });
					}
					await rejectedRetry.promise;
					return route.fulfill({ status: 503, json: { error: "Still unavailable" } });
				}
				await retry.promise;
				return route.fulfill({ json: { data: [{ id: "message", channel: "other", author: "me", text: "Recovered conversation", createdAt: "2024-01-01T00:00:00Z" }] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8930/workspace/gothamChatApp?channel=room&message=message");
		const loading = page.getByRole("status", { name: "Loading messages" });
		await loading.waitFor();
		expect(await loading.isVisible()).toBe(true);
		await mountRequests.promise;
		await ready.promise;
		pushReady?.();
		await readyRequest.promise;
		expect(requests).toBe(3);
		initial.resolve();
		const error = page.getByRole("alert").filter({ hasText: "Could not load messages" });
		await error.waitFor();
		expect(await error.isVisible()).toBe(true);
		expect(new URL(page.url()).searchParams.get("message")).toBe("message");
		retrying = true;
		await page.getByRole("main").getByRole("button", { name: "View", exact: true }).click();
		await page.getByRole("menuitem", { name: "Multi-view" }).click();
		const multi = page.getByRole("region", { name: "Multi-view" });
		await multi.waitFor();
		const retryButton = multi.getByRole("button", { name: "Try again" });
		await retryButton.focus();
		await retryButton.press("Enter");
		await retryButton.waitFor({ state: "hidden" });
		rejectedRetry.resolve();
		await retryButton.waitFor();
		expect(await retryButton.evaluate((el) => el === document.activeElement)).toBe(true);
		await retryButton.press("Enter");
		const search = page.getByRole("textbox", { name: "Search channels" });
		await retryButton.waitFor({ state: "hidden" });
		await search.focus();
		focusedRetry.resolve();
		await retryButton.waitFor();
		expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
		rejectRetry = false;
		await retryButton.press("Enter");
		await page.getByRole("button", { name: "Exit multi-view" }).click();
		expect(await loading.isVisible()).toBe(true);
		await page.evaluate(() => {
			const observer = new MutationObserver(() => {
				if (!document.querySelector("#gx-msg-message.gx-highlight")) return;
				document.body.dataset.recoveredHighlight = "true";
				observer.disconnect();
			});
			observer.observe(document.body, { attributes: true, childList: true, subtree: true });
		});
		retry.resolve();
		await page.locator('body[data-recovered-highlight="true"]').waitFor({ state: "attached" });
		await page.getByText("Recovered conversation", { exact: true }).waitFor();
		expect(new URL(page.url()).searchParams.get("channel")).toBe("other");
		expect(await error.count()).toBe(0);
		expect(await loading.count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 60_000);
