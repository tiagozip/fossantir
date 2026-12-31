import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("opening a board while the first save is pending keeps the requested board", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-pending-open-"));
	const browser = await chromium.launch();
	let releaseCreate = () => {};
	let releaseOpen = () => {};
	let releaseFailedCreate = () => {};
	let releaseSecondOpen = () => {};
	const createGate = new Promise<void>((resolve) => { releaseCreate = resolve; });
	const openGate = new Promise<void>((resolve) => { releaseOpen = resolve; });
	const failedCreateGate = new Promise<void>((resolve) => { releaseFailedCreate = resolve; });
	const secondOpenGate = new Promise<void>((resolve) => { releaseSecondOpen = resolve; });
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage();
		let createStarted = false;
		let failCreate = false;
		let creates = 0;
		let updates = 0;
		let missingAttempts = 0;
		let openStarted = false;
		await page.route("http://logx.test/**", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
			if (path === "/gotham/api/v1/shipments" && request.method() === "POST") {
				creates++;
				createStarted = true;
				if (failCreate) { await failedCreateGate; return route.fulfill({ status: 500, body: "failed" }); }
				await createGate;
				return route.fulfill({ json: { id: "board-a", title: "Board A", stages: { o: { stage: "Packed" } }, updatedAt: "2026-01-01T00:00:00Z" } });
			}
			if (path === "/gotham/api/v1/shipments/missing") {
				missingAttempts++;
				if (missingAttempts === 1) return route.fulfill({ status: 404, body: "missing" });
				return route.fulfill({ json: { id: "missing", title: "Recovered", stages: { o: { stage: "Delivered" } }, updatedAt: "2026-01-01T00:00:00Z" } });
			}
			if (path === "/gotham/api/v1/shipments/board-b") {
				if (request.method() === "PUT") updates++;
				openStarted = true;
				if (failCreate) await secondOpenGate;
				else await openGate;
				return route.fulfill({ json: { id: "board-b", title: "Board B", stages: { o: { stage: "Delivered" } }, updatedAt: "2026-01-01T00:00:00Z" } });
			}
			const data = path.endsWith("/stores") ? [{ __primaryKey: "3", city: "Lisbon" }] : path.endsWith("/products") ? [{ __primaryKey: "36", name: "Backpack" }] : path.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "36", quantity: 1, ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		const card = page.locator('fieldset[aria-label="Ordered"] .gx-lx-card');
		await card.click();
		await page.getByRole("button", { name: "Packed", exact: true }).click();
		for (let i = 0; i < 100 && !createStarted; i++) await Bun.sleep(100);
		expect(createStarted).toBe(true);
		await page.evaluate(() => { history.pushState({}, "", "?plan=board-b"); dispatchEvent(new PopStateEvent("popstate")); });
		for (let i = 0; i < 100 && !openStarted; i++) await Bun.sleep(100);
		expect(openStarted).toBe(true);
		releaseCreate();
		await page.waitForTimeout(300);
		expect(new URL(page.url()).searchParams.get("plan")).toBe("board-b");
		await page.locator('fieldset[aria-label="Ordered"] .gx-lx-card').focus();
		releaseOpen();
		await page.locator('fieldset[aria-label="Delivered"] .gx-lx-card').waitFor();
		expect(await page.locator('fieldset[aria-label="Delivered"] .gx-lx-card').evaluate((element) => element === document.activeElement)).toBe(true);
		expect(new URL(page.url()).searchParams.get("plan")).toBe("board-b");
		await page.locator('fieldset[aria-label="Delivered"] .gx-lx-card').focus();
		await page.goBack();
		await page.locator('fieldset[aria-label="Ordered"] .gx-lx-card').waitFor({ timeout: 10000 });
		expect(await page.locator('fieldset[aria-label="Ordered"] .gx-lx-card').evaluate((element) => element === document.activeElement)).toBe(true);
		expect(new URL(page.url()).searchParams.has("plan")).toBe(false);
		await page.locator('fieldset[aria-label="Ordered"] .gx-lx-card').click();
		await page.getByRole("button", { name: "Packed", exact: true }).click();
		for (let i = 0; i < 100 && creates < 2; i++) await Bun.sleep(100);
		expect(creates).toBe(2);
		expect(updates).toBe(0);
		await page.waitForFunction(() => new URLSearchParams(location.search).get("plan") === "board-a");
		await page.evaluate(() => { history.pushState({}, "", "?plan=missing"); dispatchEvent(new PopStateEvent("popstate")); });
		await page.getByText("Could not open board").waitFor({ timeout: 10000 });
		await page.getByRole("button", { name: "Retry opening board" }).focus();
		await page.keyboard.press("Enter");
		await page.locator('fieldset[aria-label="Delivered"] .gx-lx-card').waitFor();
		expect(await page.getByPlaceholder("Search shipments").evaluate((element) => element === document.activeElement)).toBe(true);
		expect(missingAttempts).toBe(2);
		expect(await page.getByText("Could not open board").count()).toBe(0);
		await page.evaluate(() => { history.pushState({}, "", "/"); dispatchEvent(new PopStateEvent("popstate")); });
		await page.locator('fieldset[aria-label="Ordered"] .gx-lx-card').waitFor();
		failCreate = true;
		await page.locator('fieldset[aria-label="Ordered"] .gx-lx-card').click();
		await page.getByRole("button", { name: "Packed", exact: true }).click();
		for (let i = 0; i < 100 && creates < 3; i++) await Bun.sleep(100);
		expect(creates).toBe(3);
		await page.evaluate(() => { history.pushState({}, "", "?plan=board-b"); dispatchEvent(new PopStateEvent("popstate")); });
		releaseFailedCreate();
		await page.waitForTimeout(300);
		expect(await page.getByText("Could not save").count()).toBe(0);
		releaseSecondOpen();
	} finally {
		releaseCreate();
		releaseOpen();
		releaseFailedCreate();
		releaseSecondOpen();
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 120_000);
