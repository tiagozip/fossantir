import { chromium, type Page } from "playwright";

let assets: Promise<{ js: string; css: string }> | undefined;

const buildAssets = () => {
	assets ??= (async () => {
		const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
		const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
		if (!bundle) throw new Error("Chat bundle missing");
		return {
			js: await bundle.text(),
			css: await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? ""),
		};
	})();
	return assets;
};

export const withChatStatePage = async (viewport: { width: number; height: number }, run: (page: Page) => Promise<void>) => {
	const { js, css } = await buildAssets();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport });
		await page.addInitScript(() => {
			window.addEventListener("gotham:inbox", (event) => event.stopImmediatePropagation());
		});
		await page.routeWebSocket("**/gotham/ws/chat", () => {});
		await page.route("**/*", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
			if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdAt: "2025-01-01T00:00:00Z" }] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "states", displayName: "State reviewer" } });
			return route.fulfill({ json: { data: [] } });
		});
		await run(page);
	} finally {
		await browser.close();
	}
};
