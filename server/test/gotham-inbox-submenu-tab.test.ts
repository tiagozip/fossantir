import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("tabbing beyond an open feed submenu dismisses the root menu", async () => {
	const directory = await mkdtemp(join(tmpdir(), "inbox-submenu-tab-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {Inbox} from ${JSON.stringify(resolve(root, "web/gotham/inbox.tsx"))}; createRoot(document.getElementById("root")).render(<Inbox/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("Inbox bundle missing");
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.hostname !== "inbox.test") return route.abort();
			if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root" style="height:615px"></div></body></html>' });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", username: "reader" } });
			if (url.pathname === "/gotham/api/users/me/prefs") return route.fulfill({ json: { muted: [], feedChannels: {} } });
			if (url.pathname === "/gotham/api/v1/boards") return route.fulfill({ json: { data: [{ id: "board", name: "Facilities", cards: [{ id: "a", title: "Review inspection notes", assignee: "reader", stage: "todo", created: "2023-06-15T19:59:00Z" }] }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://inbox.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/inbox.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const feed = page.locator(".gx-ib-feed", { hasText: "Workbench" });
		await feed.focus();
		await page.keyboard.press("Shift+F10");
		const mute = page.getByRole("menuitem", { name: "Mute feed", exact: true });
		await mute.waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Mute feed");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowRight");
		const newChannel = page.getByRole("menuitem", { name: "New channel...", exact: true });
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "New channel...");
		await page.keyboard.press("Tab");
		expect(await page.getByRole("menuitem", { name: "Mark feed as read", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Tab");
		expect(await page.getByRole("menuitem", { name: "Archive feed", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Tab");
		await mute.waitFor({ state: "detached", timeout: 3000 });
		await newChannel.waitFor({ state: "detached", timeout: 3000 });
		expect(await page.evaluate(() => document.activeElement !== document.body && !document.activeElement?.closest(".bp6-popover-content"))).toBe(true);
		await feed.focus();
		await page.keyboard.press("Shift+F10");
		await mute.waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Mute feed");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowRight");
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "New channel...");
		await page.keyboard.press("Shift+Tab");
		expect(await page.getByRole("menuitem", { name: /Move to channel/ }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Shift+Tab");
		expect(await mute.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Shift+Tab");
		await mute.waitFor({ state: "detached", timeout: 3000 });
		await newChannel.waitFor({ state: "detached", timeout: 3000 });
		expect(await page.evaluate(() => document.activeElement !== document.body && !document.activeElement?.closest(".bp6-popover-content"))).toBe(true);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
});
