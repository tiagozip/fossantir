import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("mounted compact load failure keeps retry reachable and transitions back to the board", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-loading-frame-"));
	const resource: { browser?: Browser } = {};
	let unblock = () => {};
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		resource.browser = await chromium.launch();
		const page = await resource.browser.newPage({ viewport: { width: 1280, height: 160 } });
		let failing = true;
		let hold = new Promise<void>((resolve) => { unblock = resolve; });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.hostname !== "logx.test") return route.abort();
			if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div class="gx-shell"><header style="height:32px;flex:none"></header><main class="gx-main"><div id="root"></div></main></div></body></html>' });
			if (url.pathname.endsWith("/stores")) {
				await hold;
				if (failing) return route.fulfill({ status: 503, json: {} });
			}
			const data = url.pathname.endsWith("/stores") ? [{ __primaryKey: "s", city: "Lisbon" }] : url.pathname.endsWith("/products") ? [{ __primaryKey: "p", name: "Backpack", category: "Travel" }] : url.pathname.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "p", quantity: 1, ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const loading = page.locator(".gx-lx-loading");
		await loading.waitFor();
		const workspace = (await page.locator(".gx-main").boundingBox())!;
		const spinner = (await page.locator(".bp6-spinner").boundingBox())!;
		expect((await loading.boundingBox())!.height).toBe(workspace.height);
		expect(spinner.y + spinner.height / 2).toBe(workspace.y + workspace.height / 2);
		unblock();
		const retry = page.getByRole("button", { name: "Try again", exact: true });
		await retry.waitFor();
		expect(await page.locator(".gx-lx-error").evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
		await retry.focus();
		const action = (await retry.boundingBox())!;
		expect(action.y).toBeGreaterThanOrEqual(workspace.y);
		expect(action.y + action.height).toBeLessThanOrEqual(workspace.y + workspace.height);
		expect(await page.locator(".gx-lx-error").evaluate((element) => element.scrollTop > 0)).toBe(true);
		failing = false;
		hold = new Promise<void>((resolve) => { unblock = resolve; });
		await retry.press("Enter");
		await loading.waitFor();
		expect((await loading.boundingBox())!.height).toBe(workspace.height);
		unblock();
		await page.locator(".gx-lx-card").waitFor();
		expect(await page.getByRole("textbox", { name: "Search shipments" }).evaluate((element) => element === document.activeElement)).toBe(true);
	} finally {
		unblock();
		await resource.browser?.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
