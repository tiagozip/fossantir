import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";
import { pauseSoon } from "./clock-pause";

const root = join(import.meta.dir, "../..");

test("a dismissed shell menu cannot still activate its focused row", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [{ href: "/workspace/gothamChatApp", title: "Harbor network", app: "chat" }] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.addInitScript(() => {
			const clip = { copies: 0 };
			Object.assign(window, { clip });
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => { clip.copies++; return Promise.resolve(); } } });
		});
		await page.goto(`${server.url}workspace/graph`);
		await page.locator(".gx-bar-graph").waitFor();
		await page.evaluate(() => {
			(window as unknown as { commands: string[] }).commands = [];
			addEventListener("gotham:command", (event) => {
				(window as unknown as { commands: string[] }).commands.push(String((event as CustomEvent<string>).detail));
			});
		});
		await page.clock.install();
		const commands = () => page.evaluate(() => (window as unknown as { commands: string[] }).commands);
		const file = page.getByRole("button", { name: "File", exact: true });
		await file.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => !!document.activeElement?.closest(".gx-app-menu"));
		const row = page.getByRole("menuitem", { name: "New graph", exact: true });
		await row.focus();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await page.clock.resume();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await commands()).toEqual([]);
		await page.keyboard.press("Escape");
		await page.locator(".gx-app-menu").waitFor({ state: "detached" });
		const launcher = page.getByRole("button", { name: "Open applications", exact: true });
		await launcher.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => !!document.activeElement?.closest(".gx-launcher-menu"));
		const chat = page.getByRole("menuitem", { name: "Chat", exact: true });
		await chat.focus();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await page.clock.resume();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(page.url()).toContain("/workspace/graph");
		await page.keyboard.press("Escape");
		await page.locator(".gx-launcher-menu").waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Recent activity", exact: true }).focus();
		await page.keyboard.press("Enter");
		const recentRow = page.locator(".gx-recent-menu [role=menuitem]").filter({ hasText: "Harbor network" });
		await recentRow.waitFor();
		await recentRow.focus();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await page.clock.resume();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(page.url()).toContain("/workspace/graph");
		await page.keyboard.press("Escape");
		await page.locator(".gx-recent-menu [role=menu]").waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Account", exact: true }).focus();
		await page.keyboard.press("Enter");
		const settingsRow = page.locator(".gx-account-menu [role=menuitem]").filter({ hasText: "Gotham settings" });
		await settingsRow.waitFor();
		await settingsRow.focus();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await page.clock.resume();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(page.url()).toContain("/workspace/graph");
		await page.keyboard.press("Escape");
		await page.locator(".gx-account-menu").waitFor({ state: "detached" });
		for (const [name, menu] of [
			["File", ".gx-app-menu"],
			["Open applications", ".gx-launcher-menu"],
			["Quick actions", ".gx-quick-menu"],
			["Account", ".gx-account-menu"],
		] as const) {
			const trigger = page.getByRole("button", { name, exact: true });
			await trigger.focus();
			await page.keyboard.down("Space");
			await page.waitForFunction((selector) => !!document.activeElement?.closest(selector), menu);
			await pauseSoon(page);
			await page.keyboard.press("Escape");
			await page.keyboard.up("Space");
			await page.clock.resume();
			await page.locator(menu).waitFor({ state: "detached" });
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			expect(await page.locator(menu).count(), name).toBe(0);
			await trigger.focus();
			await page.keyboard.down("Space");
			await page.waitForFunction((selector) => !!document.activeElement?.closest(selector), menu);
			await pauseSoon(page);
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			await page.keyboard.up("Space");
			await page.clock.resume();
			await page.locator(menu).waitFor({ state: "detached" });
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			expect(await page.locator(menu).count(), `${name} early tab`).toBe(0);
		}
		const recent = page.getByRole("button", { name: "Recent activity", exact: true });
		await recent.focus();
		await page.keyboard.down("Space");
		await page.waitForFunction(() => !!document.activeElement?.closest(".gx-recent-menu"));
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => document.activeElement?.classList.contains("gx-bar-share"))).toBe(true);
		await page.keyboard.up("Space");
		await page.clock.resume();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await page.evaluate(() => (window as unknown as { clip: { copies: number } }).clip.copies)).toBe(0);
		for (const name of ["File", "Open applications", "Quick actions", "Account"]) {
			const trigger = page.getByRole("button", { name, exact: true });
			await trigger.focus();
			await pauseSoon(page);
			await page.keyboard.down("Space");
			await page.keyboard.press("Escape");
			await page.keyboard.up("Space");
			await page.keyboard.press("Tab");
			await page.clock.resume();
			await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 600)));
			expect(await page.locator(".gx-shell-menu").count(), `${name} pre-open escape`).toBe(0);
			expect(await page.evaluate(() => (window as unknown as { clip: { copies: number } }).clip.copies), `${name} pre-open escape`).toBe(0);
		}
		for (const [name, menu] of [
			["File", ".gx-app-menu"],
			["Open applications", ".gx-launcher-menu"],
			["Quick actions", ".gx-quick-menu"],
			["Account", ".gx-account-menu"],
		] as const) {
			const trigger = page.getByRole("button", { name, exact: true });
			for (let round = 0; round < 4; round++) {
				await trigger.focus();
				await page.keyboard.press("Enter");
				await page.waitForFunction((selector) => !!document.activeElement?.closest(selector), menu);
				await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 500)));
				expect(await page.evaluate(() => document.activeElement?.getAttribute("role")), `${name} reopen ${round}`).toBe("menuitem");
				await page.keyboard.press("Escape");
				await page.locator(menu).waitFor({ state: "detached" });
			}
		}
		const search = page.getByRole("textbox", { name: "Search", exact: true });
		for (const name of ["File", "Quick actions", "Open applications"]) {
			const trigger = page.getByRole("button", { name, exact: true });
			await trigger.focus();
			await page.keyboard.down("Space");
			await page.waitForFunction(() => !!document.activeElement?.closest(".gx-shell-menu"));
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			await page.keyboard.up("Space");
			await page.waitForFunction(() => !document.querySelector(".gx-shell-menu"));
			await trigger.click();
			await page.locator(".gx-shell-menu").first().waitFor();
			await page.mouse.click(600, 500);
			await page.waitForFunction(() => !document.querySelector(".gx-shell-menu"));
			await search.fill("stale");
			await search.focus();
			await page.keyboard.press("Escape");
			expect(await search.inputValue(), `${name} search escape`).toBe("");
			expect(await search.evaluate((node) => document.activeElement === node), `${name} search blur`).toBe(false);
			await search.focus();
			await page.keyboard.press("Tab");
			expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), `${name} search tab`).toBe("Account");
			expect(await page.locator(".gx-shell-menu").count(), `${name} search tab`).toBe(0);
		}
		const quick = page.getByRole("button", { name: "Quick actions", exact: true });
		await quick.focus();
		await page.keyboard.down("Space");
		await page.waitForFunction(() => !!document.activeElement?.closest(".gx-quick-menu"));
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Shift+Tab");
		const back = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent);
		await page.keyboard.up("Space");
		await page.clock.resume();
		await page.locator(".gx-quick-menu").waitFor({ state: "detached" });
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await page.evaluate(() => (window as unknown as { clip: { copies: number } }).clip.copies), `shift tab to ${back}`).toBe(0);
		expect(await page.locator(".gx-shell-menu").count(), `shift tab to ${back}`).toBe(0);
		expect(await page.evaluate(() => Array.from(document.querySelectorAll(".gx-bar .bp6-active")).map((node) => node.getAttribute("aria-label") ?? node.textContent)), "stuck pressed paint").toEqual([]);
		const support = page.getByRole("button", { name: "Support", exact: true });
		await support.focus();
		await page.keyboard.down("Space");
		await page.waitForFunction(() => !!document.activeElement?.closest(".gx-app-menu"));
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Copy link");
		await page.keyboard.up("Space");
		await page.clock.resume();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await page.evaluate(() => (window as unknown as { clip: { copies: number } }).clip.copies)).toBe(0);
		expect(await page.evaluate(() => Array.from(document.querySelectorAll(".gx-bar .bp6-active")).map((node) => node.getAttribute("aria-label") ?? node.textContent)), "copy link pressed paint").toEqual([]);
		const edit = page.getByRole("button", { name: "Edit", exact: true });
		await file.focus();
		await page.keyboard.down("Space");
		await page.waitForFunction(() => document.activeElement?.closest(".gx-app-menu")?.textContent?.includes("New graph"));
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		expect(await edit.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.down("Enter");
		await page.keyboard.up("Space");
		await page.keyboard.up("Enter");
		await page.clock.resume();
		await page.waitForFunction(() => document.activeElement?.closest(".gx-app-menu")?.textContent?.includes("Find objects"));
		expect(await edit.getAttribute("aria-expanded")).toBe("true");
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => !document.querySelector(".gx-app-menu"));
		await file.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => !!document.activeElement?.closest(".gx-app-menu"));
		await page.getByRole("menuitem", { name: "New graph", exact: true }).press("Enter");
		await page.waitForFunction(() => (window as unknown as { commands: string[] }).commands.includes("new"));
		expect(await commands()).toEqual(["new"]);
	} finally {
		await browser?.close();
		server.stop(true);
	}
}, 600_000);
