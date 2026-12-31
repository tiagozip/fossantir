import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const room = { id: "general", name: "General", kind: "channel" };
const origin = "http://localhost:8931";

const build = async () => {
	const result = await Bun.build({
		entrypoints: [join(import.meta.dir, "../../web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	expect(result.success).toBe(true);
	const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
	const own = await result.outputs.find((o) => o.path.endsWith(".css"))?.text();
	const blueprint = await Bun.file(join(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	return { js: js ?? "", css: blueprint + (own ?? "") };
};

const open = async (size: { width: number; height: number }, channels: unknown[], messages: unknown[]) => {
	const { js, css } = await build();
	const browser = await chromium.launch();
	const page = await browser.newPage({ viewport: size });
	await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
	await page.route("**/*", async (route) => {
		const { pathname } = new URL(route.request().url());
		if (pathname === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>' });
		if (pathname === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: js });
		if (pathname === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
		if (pathname === "/gotham/api/v1/channels") return route.fulfill({ json: { data: channels } });
		if (pathname === "/gotham/api/v1/messages") return route.fulfill({ json: { data: messages } });
		if (pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "alex", initials: "AX", displayName: "Alex" } });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto(`${origin}/workspace/gothamChatApp`);
	return { browser, page };
};

const overflowing = (page: import("playwright").Page) =>
	page.evaluate(() => {
		const root = document.querySelector(".gx-ch") as HTMLElement;
		const box = root.getBoundingClientRect();
		return [...root.querySelectorAll<HTMLElement>("button, input, textarea, .gx-ch-badge")]
			.filter((el) => el.offsetParent !== null)
			.filter((el) => {
				const r = el.getBoundingClientRect();
				return r.width > 0 && (r.right > box.right + 1 || r.left < box.left - 1);
			})
			.map((el) => el.getAttribute("aria-label") ?? el.textContent?.slice(0, 20) ?? el.className);
	});

for (const size of [{ width: 1280, height: 720 }, { width: 800, height: 600 }, { width: 480, height: 700 }]) {
	test(`chat controls stay inside the window at ${size.width}px`, async () => {
		const messages = [{ id: "m1", channel: room.id, author: "alex", text: "Hello", createdAt: "2025-06-01T10:00:00Z" }];
		const { browser, page } = await open(size, [room], messages);
		try {
			await page.getByText("Hello", { exact: true }).waitFor({ timeout: 8000 });
			expect(await overflowing(page)).toEqual([]);
		} finally {
			await browser.close();
		}
	});
}

test("an empty chat shows guidance instead of a blank room", async () => {
	const { browser, page } = await open({ width: 1024, height: 700 }, [], []);
	try {
		await page.locator(".gx-ch").waitFor({ timeout: 8000 });
		await page.waitForTimeout(500);
		expect((await page.locator(".gx-ch-main").innerText()).trim().length).toBeGreaterThan(0);
		expect(await overflowing(page)).toEqual([]);
	} finally {
		await browser.close();
	}
});
