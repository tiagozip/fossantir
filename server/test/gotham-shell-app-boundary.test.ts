import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("an app that throws while rendering leaves the bar usable and offers a reload", async () => {
	const scratch = mkdtempSync(join(root, "node_modules/.boundary-"));
	const entry = join(scratch, "entry.tsx");
	writeFileSync(
		entry,
		`import { createRoot } from "react-dom/client";
import { useState } from "react";
import { AppBoundary } from "${join(root, "web/gotham/app-boundary.tsx")}";
import "${join(root, "web/gotham/gotham.css")}";
const Boom = () => { throw new Error(location.search.includes("long") ? "W".repeat(500) : "graph store unavailable"); };
const Ok = () => <p id="ok">fine</p>;
const Shell = () => {
	const [broken, setBroken] = useState(true);
	return (
		<div className="gx-shell bp6-dark">
			<header className="gx-bar"><button id="toggle" onClick={() => setBroken(false)}>toggle</button></header>
			<main className="gx-main">
				<AppBoundary name="Graph">{broken ? <Boom /> : <Ok />}</AppBoundary>
			</main>
		</div>
	);
};
createRoot(document.getElementById("root")!).render(<Shell />);
`,
	);
	const built = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((log) => log.message).join("\n"));
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("missing bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1024, height: 220 } });
		await page.goto(server.url.toString());
		await page.locator(".gx-app-error").waitFor();
		expect(await page.locator(".gx-app-error").innerText()).toContain("Graph hit an error");
		expect(await page.locator(".gx-app-error").innerText()).toContain("graph store unavailable");
		expect(await page.locator("#toggle").isVisible()).toBe(true);
		const reload = page.getByRole("button", { name: "Reload" });
		const box = await reload.boundingBox();
		expect(box && box.y + box.height <= 220).toBe(true);
		let reloaded = false;
		page.on("framenavigated", () => {
			reloaded = true;
		});
		await reload.click();
		await page.waitForLoadState("load");
		expect(reloaded).toBe(true);
		await page.setViewportSize({ width: 320, height: 220 });
		await page.goto(`${server.url}?long`);
		await page.locator(".gx-app-error").waitFor();
		const failure = page.locator(".gx-app-error");
		expect(await failure.innerText()).toContain("W".repeat(500));
		const geometry = await failure.evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth }));
		expect(geometry.scroll).toBeLessThanOrEqual(geometry.client);
		await reload.focus();
		const focusedReload = await reload.boundingBox();
		if (!focusedReload) throw new Error("Missing failure recovery control");
		expect(focusedReload.x).toBeGreaterThanOrEqual(0);
		expect(focusedReload.x + focusedReload.width).toBeLessThanOrEqual(320);
		expect(focusedReload.y).toBeGreaterThanOrEqual(32);
		expect(focusedReload.y + focusedReload.height).toBeLessThanOrEqual(220);
		for (const height of [160, 220, 320, 400, 616]) {
			await page.setViewportSize({ width: 320, height });
			await page.locator("#toggle").focus();
			await failure.evaluate((element) => { element.scrollTop = 0; });
			const firstChild = await failure.locator(":scope > *").first().boundingBox();
			if (!firstChild) throw new Error("Missing failure heading region");
			expect(firstChild.y, `${height}px`).toBeGreaterThanOrEqual(32);
			await reload.focus();
			const button = await reload.boundingBox();
			if (!button) throw new Error("Missing focused recovery control");
			expect(button.y, `${height}px`).toBeGreaterThanOrEqual(32);
			expect(button.y + button.height, `${height}px`).toBeLessThanOrEqual(height + 1);
		}
	} finally {
		await browser.close();
		server.stop(true);
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
