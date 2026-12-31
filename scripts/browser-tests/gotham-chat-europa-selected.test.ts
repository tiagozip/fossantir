import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Europa selection uses its own blue edge and preserves default selection", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Chat bundle missing");
	const js = await bundle.text();
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? "");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1662, height: 1080 } });
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("**/*", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
			if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "first", name: "General", kind: "channel" }, { id: "second", name: "Facilities", kind: "channel" }] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "me", displayName: "Me" } });
			return route.fulfill({ json: { data: [] } });
		});
		for (const europa of [true, false]) {
			await page.goto(`http://localhost:8930/workspace/gothamChatApp${europa ? "?appearance=europa" : ""}`);
			const general = page.getByRole("button", { name: "General", exact: true });
			await general.waitFor();
			await page.mouse.move(1200, 600);
			expect(await general.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(europa ? "rgb(54, 59, 70)" : "rgb(76, 82, 94)");
			expect(await general.evaluate((el) => getComputedStyle(el).boxShadow)).toBe(europa ? "rgb(75, 118, 216) 5px 0px 0px 0px inset" : "none");
			if (europa && process.env.CHAT_EUROPA_SELECTED_CAPTURE) {
				const capture = process.env.CHAT_EUROPA_SELECTED_CAPTURE;
				await general.screenshot({ path: `${capture}/selected-after.png` });
				await general.evaluate((el) => { el.style.background = "#4c525e"; el.style.boxShadow = "none"; });
				await general.screenshot({ path: `${capture}/selected-before.png` });
				await general.evaluate((el) => { el.style.removeProperty("background"); el.style.removeProperty("box-shadow"); });
			}
			const facilities = page.getByRole("button", { name: "Facilities", exact: true });
			await facilities.focus();
			await facilities.press("Enter");
			expect(await facilities.getAttribute("aria-current")).toBe("page");
			expect(await general.getAttribute("aria-current")).toBeNull();
			expect(await facilities.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(europa ? "rgb(54, 59, 70)" : "rgb(76, 82, 94)");
		}
	} finally {
		await browser.close();
	}
}, 60_000);
