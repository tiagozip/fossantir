import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("public retry restores focus to Store or Try again without stealing later focus", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-public-retry-focus-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage();
		let failing = true;
		let release: (() => void) | undefined;
		let loading: Promise<void> | undefined;
		await page.route("http://logx.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><button id="shell">Shell action</button><div id="root" data-public-token="snapshot"></div></body></html>' });
			if (path.endsWith("/stores") && loading) await loading;
			if (path.endsWith("/stores") && failing) return route.fulfill({ status: 503, json: {} });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "1", city: "Harbor" }] : [];
			return route.fulfill({ json: { data } });
		});
		const mount = async () => {
			await page.goto("http://logx.test/");
			await page.addScriptTag({ content: script, type: "module" });
			await page.getByRole("heading", { name: "Could not load shipments" }).waitFor();
		};
		await mount();
		const retry = page.getByRole("button", { name: "Try again" });
		loading = new Promise<void>((resolve) => { release = resolve; });
		await retry.press("Enter");
		await page.getByRole("progressbar").waitFor();
		expect(await page.getByRole("status", { name: "Loading shipments" }).count()).toBe(1);
		release?.();
		loading = undefined;
		await retry.waitFor();
		expect(await retry.evaluate((element) => element === document.activeElement)).toBe(true);
		failing = false;
		await page.keyboard.press("Enter");
		const search = page.getByRole("button", { name: "All stores", exact: true });
		await search.waitFor();
		expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.getByRole("status", { name: /Saving|Saved|Could not save/ }).count()).toBe(0);
		failing = true;
		await mount();
		failing = false;
		loading = new Promise<void>((resolve) => { release = resolve; });
		await page.getByRole("button", { name: "Try again" }).press("Enter");
		await page.getByRole("progressbar").waitFor();
		await page.getByRole("button", { name: "Shell action" }).focus();
		release?.();
		await search.waitFor();
		expect(await page.getByRole("button", { name: "Shell action" }).evaluate((element) => element === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
