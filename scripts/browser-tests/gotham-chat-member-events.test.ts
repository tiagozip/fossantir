import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

const room = { id: "general", name: "General", kind: "channel" };
const root = { id: "note", channel: room.id, text: "Review this note", author: "sam", createdAt: "2025-06-01T10:00:00Z" };
const events = [
	{ id: "e1", channel: room.id, text: "", author: "alex", system: "invited", subject: "sam", createdAt: "2025-06-01T10:01:00Z" },
	{ id: "e2", channel: room.id, text: "", author: "sam", system: "joined", subject: "sam", createdAt: "2025-06-01T10:01:01Z" },
	{ id: "e3", channel: room.id, text: "", author: "sam", system: "left", subject: "sam", createdAt: "2025-06-01T10:02:00Z" },
];
const origin = "http://localhost:8931";

const fonts = `@font-face{font-family:source-sans-pro;font-weight:400;src:url(/font400) format("woff2")}@font-face{font-family:source-sans-pro;font-weight:600;src:url(/font600) format("woff2")}@font-face{font-family:source-sans-pro;font-weight:700;src:url(/font700) format("woff2")}`;
const fontPaths: Record<string, string> = {
	"/font400": join(import.meta.dir, "../../bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2"),
	"/font600": join(import.meta.dir, "../../bundles/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2"),
	"/font700": join(import.meta.dir, "../../bundles/frontend/9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885.woff2"),
};

const withChat = async (run: (page: Page) => Promise<void>) => {
	const build = await Bun.build({
		entrypoints: [join(import.meta.dir, "../../web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	expect(build.success).toBe(true);
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Missing browser bundle");
	const js = await bundle.text();
	const ownCss = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const blueprint = await Bun.file(join(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const css = fonts + blueprint + (ownCss ?? "");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("**/*", async (route) => {
			const { pathname } = new URL(route.request().url());
			if (pathname === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>' });
			if (pathname === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (pathname === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (pathname in fontPaths) return route.fulfill({ contentType: "font/woff2", path: fontPaths[pathname] });
			if (pathname === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [room] } });
			if (pathname === "/gotham/api/v1/messages") return route.fulfill({ json: route.request().method() === "POST" ? { ...root, ...route.request().postDataJSON(), id: "reply" } : { data: [root, ...events] } });
			if (pathname === "/gotham/api/users/me/prefs") return route.fulfill({ json: { seen: { general: "2025-06-01T09:00:00Z" } } });
			if (pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "alex", initials: "AX", displayName: "Alex" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/gothamChatApp`);
		await page.getByText(root.text, { exact: true }).waitFor({ timeout: 5000 }).catch(async (error) => {
			throw new Error(`${error.message}\n${errors.join("\n")}\n${await page.locator("body").textContent()}`);
		});
		const loaded = await page.evaluate(async () => {
			const faces = await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`)));
			return faces.every((matches) => matches.some((face) => face.status === "loaded"));
		});
		expect(loaded).toBe(true);
		await run(page);
	} finally {
		await browser.close();
	}
};

test("membership events render as system lines without message actions", () =>
	withChat(async (page) => {
		const lines = page.locator(".gx-ch-system");
		await lines.first().waitFor();
		expect(await lines.allTextContents()).toEqual([expect.stringMatching(/invited/), expect.stringMatching(/joined the channel\.$/), expect.stringMatching(/left the channel\.$/)]);
		await lines.first().click({ button: "right" });
		expect(await page.getByText("Reply in thread", { exact: true }).count()).toBe(0);
		await page.getByText(root.text, { exact: true }).click({ button: "right" });
		await page.getByText("Reply in thread", { exact: true }).last().waitFor({ timeout: 5000 });
	}));
