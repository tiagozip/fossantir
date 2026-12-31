import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("public-link action and clipboard failures announce alerts, revert failed expiry and ignore ABA stale writes", async () => {
	const built = await Bun.build({
		entrypoints: ["shell-feedback-fixture"],
		target: "browser",
		format: "iife",
		minify: true,
		define: { "process.env.NODE_ENV": '"production"' },
		plugins: [
			{
				name: "shell-feedback-fixture",
				setup(build) {
					build.onResolve({ filter: /^shell-feedback-fixture$/ }, () => ({ path: "fixture", namespace: "fixture" }));
					build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
						loader: "tsx",
						resolveDir: root,
						contents: `import { useState } from "react"; import { createRoot } from "react-dom/client"; import { PublicLinkPanel } from "./web/gotham/public-link"; const App = () => { const [rid, setRid] = useState("graph-a"); (window as unknown as { setRid: (next: string) => void }).setRid = setRid; return <PublicLinkPanel rid={rid} />; }; createRoot(document.getElementById("root")!).render(<App />);`,
					}));
				},
			},
		],
	});
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs[0].text();
	const [bp, own] = await Promise.all([
		Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text(),
		Bun.file(join(root, "web/gotham/gotham.css")).text(),
	]);
	const linkA = { path: "/public/a", token: "a", createdAt: "2026-01-01T00:00:00Z", publishedAt: "2026-01-01T00:00:00Z", expiresAt: "2026-02-01T00:00:00Z", views: 2 };
	const linkB = { ...linkA, path: "/public/b", token: "b" };
	const staleLinkA = { ...linkA, views: 99 };
	const staleStarted = Promise.withResolvers<void>();
	const releaseStale = Promise.withResolvers<void>();
	let republishes = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 120,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${bp}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/public-links/graph-b" && request.method === "GET") return Response.json({ allowed: true, canManage: true, link: linkB });
			if (path === "/gotham/api/public-links/graph-a" && request.method === "GET") return Response.json({ allowed: true, canManage: true, link: linkA });
			if (path === "/gotham/api/public-links/graph-a" && request.method === "PATCH") return new Response("Unavailable", { status: 503 });
			if (path === "/gotham/api/public-links/graph-a/republish") {
				const attempt = ++republishes;
				if (attempt === 1) return new Response("Unavailable", { status: 503 });
				if (attempt === 2) return Response.json({ allowed: true, canManage: true, link: linkA });
				staleStarted.resolve();
				await releaseStale.promise;
				return Response.json({ allowed: true, canManage: true, link: staleLinkA });
			}
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		page.setDefaultTimeout(30_000);
		await page.goto(server.url.href);
		const republish = page.getByRole("button", { name: "Republish", exact: true });
		await republish.waitFor();
		await republish.focus();
		await page.keyboard.press("Enter");
		await page.getByText("Something went wrong. Try again.", { exact: true }).waitFor();
		const alert = page.getByRole("alert");
		expect(await alert.count()).toBe(1);
		expect(await alert.innerText()).toBe("Something went wrong. Try again.");
		expect(await alert.evaluate((node) => getComputedStyle(node).color)).toBe("rgb(250, 153, 156)");
		expect(await republish.evaluate((node) => node === document.activeElement)).toBe(true);

		await page.keyboard.press("Enter");
		const status = page.getByRole("status");
		await status.waitFor();
		expect(await status.innerText()).toBe("Snapshot republished.");
		expect(await page.getByRole("alert").count()).toBe(0);

		const expires = page.getByLabel("Link expires after");
		expect(await expires.inputValue()).toBe("30");
		await expires.selectOption("90");
		await page.getByText("Something went wrong. Try again.", { exact: true }).waitFor();
		expect(await alert.innerText()).toBe("Something went wrong. Try again.");
		expect(await expires.inputValue()).toBe("30");

		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("Denied")) } }));
		await page.getByRole("button", { name: "Copy public link" }).click();
		await page.getByText("Could not copy. Select the link and copy it.", { exact: true }).waitFor();
		expect(await alert.innerText()).toBe("Could not copy. Select the link and copy it.");
		expect(await alert.evaluate((node) => getComputedStyle(node).color)).toBe("rgb(250, 153, 156)");

		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.resolve() } }));
		await page.getByRole("button", { name: "Copy public link" }).click();
		await status.waitFor();
		expect(await status.innerText()).toBe("Public link copied.");
		expect(await page.getByRole("alert").count()).toBe(0);

		await republish.click();
		await staleStarted.promise;
		await page.evaluate(() => (window as unknown as { setRid: (next: string) => void }).setRid("graph-b"));
		await page.waitForFunction(() => (document.querySelector('input[aria-label="Public link"]') as HTMLInputElement | null)?.value.endsWith("/public/b"));
		await page.evaluate(() => (window as unknown as { setRid: (next: string) => void }).setRid("graph-a"));
		await page.waitForFunction(() => (document.querySelector('input[aria-label="Public link"]') as HTMLInputElement | null)?.value.endsWith("/public/a"));
		const arrived = page.waitForResponse((response) => response.url().endsWith("/graph-a/republish"));
		releaseStale.resolve();
		await (await arrived).finished();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await page.getByText("2 views.", { exact: false }).count()).toBe(1);
		expect(await page.getByText("Snapshot republished.").count()).toBe(0);
	} finally {
		releaseStale.resolve();
		await browser?.close();
		server.stop(true);
	}
}, 300_000);
