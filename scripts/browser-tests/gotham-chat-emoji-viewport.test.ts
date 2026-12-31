import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium, type Page } from "playwright";

let browser: Browser | undefined;
let page: Page | undefined;

beforeAll(async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const bundle = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!bundle) throw new Error("Chat bundle missing");
	const js = await bundle.text();
	const css = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text() + (await build.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? "");
	browser = await chromium.launch();
	page = await browser.newPage();
	await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
	await page.route("**/*", (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>' });
		if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js });
		if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: css });
		if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: [{ id: "room", name: "General", kind: "channel" }] } });
		if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "me", displayName: "Me" } });
		if (path === "/gotham/assets/emoji.json") return route.fulfill({ json: [...Array.from({ length: 36 }, (_, i) => [String.fromCodePoint(0x1f600 + i), `face ${i}`, 0, "happy"]), ["🐻", "bear", 3, "animal"], ...Array.from({ length: 36 }, (_, i) => [String.fromCodePoint(0x1f400 + i), `animal ${i}`, 3, "animal"]), ...Array.from({ length: 36 }, (_, i) => [String.fromCodePoint(0x1f1e6 + i), `flag ${i}`, 9, "flag"])] });
		return route.fulfill({ json: { data: [] } });
	});
}, 60_000);

afterAll(async () => {
	await browser?.close();
});

for (const viewport of [{ width: 320, height: 640 }, { width: 480, height: 360 }, { width: 1280, height: 900 }]) {
	test(`emoji picker stays usable at ${viewport.width}x${viewport.height}`, async () => {
		if (!page) throw new Error("Page not initialized");
		await page.setViewportSize(viewport);
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByRole("textbox", { name: "Message", exact: true }).waitFor();
		const closePanel = page.getByRole("button", { name: "Close panel" });
		if (viewport.width > 700) await closePanel.click();
		expect(await closePanel.count()).toBe(0);
		await page.getByRole("textbox", { name: "Message", exact: true }).fill("");
		await page.getByRole("button", { name: "Insert emoji" }).click();
		const picker = page.getByRole("dialog", { name: "Emoji picker" });
		await picker.getByRole("button", { name: "face 0", exact: true }).waitFor();
		const bounds = await picker.boundingBox();
		if (!bounds) throw new Error("Emoji picker missing");
		expect(bounds.x).toBeGreaterThanOrEqual(0);
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
		expect(bounds.y).toBeGreaterThanOrEqual(0);
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
		expect(await picker.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		const tone = picker.getByRole("button", { name: "Skin tone 1", exact: true });
		await tone.focus();
		await tone.press("Enter");
		expect(await picker.isVisible()).toBe(true);
		expect(await tone.getAttribute("aria-pressed")).toBe("true");
		const tab = picker.getByRole("tab", { name: "Animals and nature" });
		const search = picker.getByRole("textbox", { name: "Search emoji" });
		await search.fill("happy");
		await tab.focus();
		await tab.press("Enter");
		expect(await picker.isVisible()).toBe(true);
		expect(await tab.getAttribute("aria-selected")).toBe("true");
		await picker.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await tab.getAttribute("aria-selected")).toBe("true");
		expect(await search.inputValue()).toBe("");
		await search.focus();
		await search.dispatchEvent("keydown", { key: "Enter", isComposing: true });
		expect(await picker.isVisible()).toBe(true);
		expect(await page.getByRole("textbox", { name: "Message", exact: true }).inputValue()).toBe("");
		await search.press("Enter");
		await picker.waitFor({ state: "hidden" });
		expect(await page.getByRole("textbox", { name: "Message", exact: true }).inputValue()).toContain("🐻");
	}, 60_000);
}
