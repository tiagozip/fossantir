import { expect, test } from "bun:test";
import { chromium } from "playwright";

const workspace = "/workspace/dossier";
const report = `${workspace}?dossier=report`;
const endpoint = "/gotham/api/v1/dossiers/report";
const item = { id: "report", title: "Report", content: [{ type: "p", spans: [{ text: "Saved text" }] }], objects: [] };

test("keeps keyboard focus through repeated dossier load failures with a retained draft", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(path).text()))).join("\n");
	const browser = await chromium.launch();
	const retries = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 220 } });
		page.setDefaultTimeout(10_000);
		let reads = 0;
		let writes = 0;
		await page.addInitScript(() => {
			const schedule = window.setTimeout.bind(window);
			window.setTimeout = (fn, delay, ...args) => schedule(fn, delay === 600 ? 120_000 : delay, ...args);
		});
		await page.route("http://dossier.test/**", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === workspace) return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div class="gx-shell"><header class="gx-bar gx-bar-dossier"><button type="button">Outside Dossier</button></header><main class="gx-main" id="root"></main></div><script type="module" src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === endpoint) {
				if (request.method() === "PUT") {
					writes++;
					return route.fulfill({ status: 503, json: {} });
				}
				const attempt = ++reads;
				if (attempt === 1) return route.fulfill({ json: item });
				await retries[attempt - 3]?.promise;
				return route.fulfill({ status: 503, json: {} });
			}
			return route.fulfill({ json: { data: [] } });
		});
		const navigate = (path: string) => page.evaluate((path) => {
			history.pushState(null, "", path);
			dispatchEvent(new PopStateEvent("popstate"));
		}, path);
		await page.goto(`http://dossier.test${report}`, { waitUntil: "domcontentloaded" });
		const editor = page.getByLabel("Dossier text", { exact: true });
		await editor.press("End");
		await page.keyboard.insertText(" retained edit");
		await navigate(workspace);
		await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
		await navigate(report);
		const recovery = page.getByRole("region", { name: "Unsaved draft recovery" });
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		const allDossiers = page.getByRole("button", { name: "All dossiers", exact: true });
		const outside = page.getByRole("button", { name: "Outside Dossier", exact: true });
		const loading = page.getByRole("status", { name: "Loading dossier", exact: true });
		const focused = (locator: typeof retry) => locator.evaluate((node) => node === document.activeElement);
		const boundsInViewport = (locator: typeof retry) => locator.evaluate((node) => {
			const bounds = node.getBoundingClientRect();
			return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 32 && bounds.bottom <= innerHeight;
		});
		await recovery.getByText("View unsaved drafts", { exact: true }).click();
		const draft = recovery.getByLabel("Unsaved drafts JSON");
		const retained = await draft.inputValue();
		expect(retained).toContain("retained edit");
		expect(writes).toBe(2);

		await retry.focus();
		await page.keyboard.press("Enter");
		await loading.waitFor();
		expect(await page.evaluate(() => document.activeElement?.tagName === "BUTTON" ? document.activeElement.textContent?.trim() : document.activeElement?.tagName)).toBe("All dossiers");
		expect(await boundsInViewport(allDossiers)).toBe(true);
		expect(await draft.inputValue()).toBe(retained);
		retries[0].resolve();
		await loading.waitFor({ state: "detached" });
		await retry.waitFor();
		expect(await focused(retry)).toBe(true);
		expect(await boundsInViewport(retry)).toBe(true);
		expect(await draft.inputValue()).toBe(retained);

		await page.keyboard.press("Enter");
		await loading.waitFor();
		await outside.focus();
		retries[1].resolve();
		await loading.waitFor({ state: "detached" });
		await retry.waitFor();
		expect(await focused(outside)).toBe(true);
		expect(await draft.inputValue()).toBe(retained);
		expect(reads).toBe(4);
		expect(writes).toBe(2);
	} finally {
		for (const retry of retries) retry.resolve();
		await browser.close();
	}
});
