import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps dossier Retry focused through pending reads, repeat failures, empty recovery and intentional focus changes", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const failed = Promise.withResolvers<void>();
	const recovered = Promise.withResolvers<void>();
	const retryStarted = Promise.withResolvers<void>();
	const emptyRecovered = Promise.withResolvers<void>();
	const cancelKept = Promise.withResolvers<void>();
	let reads = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "Supplier review", source: "Supplier/north", body: "Review notes", annotations: [] }] });
			if (path === "/gotham/api/v1/dossiers") {
				const read = ++reads;
				if (read === 2) {
					retryStarted.resolve();
					await failed.promise;
				}
				if (read < 3 || read === 4 || read === 6) return Response.json({}, { status: 503 });
				if (read === 3) {
					await recovered.promise;
					return Response.json({ data: [{ id: "d1", title: "Review dossier" }] });
				}
				if (read === 5) {
					await emptyRecovered.promise;
					return Response.json({ data: [] });
				}
				await cancelKept.promise;
				return Response.json({ data: [{ id: "d1", title: "Review dossier" }] });
			}
			if (path.startsWith("/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		await page.locator(".gx-br-result").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to dossier" });
		const retry = dialog.getByRole("button", { name: "Retry" });
		await retry.waitFor();
		await retry.focus();
		await retry.evaluate((button) => {
			(button as HTMLElement).click();
			(button as HTMLElement).click();
		});
		await retryStarted.promise;
		expect(await dialog.getByRole("button", { name: "Retry" }).count()).toBe(1);
		expect(await retry.getAttribute("aria-disabled")).toBe("true");
		expect(await retry.evaluate((button) => document.activeElement === button)).toBe(true);
		await page.keyboard.press("Enter");
		failed.resolve();
		await dialog.locator("button:not([aria-disabled='true'])").and(retry).waitFor();
		expect(reads).toBe(2);
		expect(await retry.evaluate((button) => document.activeElement === button)).toBe(true);
		await page.keyboard.press("Enter");
		await dialog.locator('button[aria-disabled="true"]').and(retry).waitFor();
		recovered.resolve();
		const select = dialog.getByRole("combobox", { name: "Dossier" });
		await select.waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Dossier");
		expect(await select.inputValue()).toBe("d1");
		expect(reads).toBe(3);

		await dialog.getByRole("button", { name: "Cancel" }).click();
		await dialog.waitFor({ state: "detached" });

		await page.locator(".gx-br-result").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		await retry.waitFor();
		await retry.focus();
		await page.keyboard.press("Enter");
		await dialog.locator('button[aria-disabled="true"]').and(retry).waitFor();
		emptyRecovered.resolve();
		await dialog.getByText("No dossiers available. Create one in Dossier first.").waitFor();
		const cancel = dialog.getByRole("button", { name: "Cancel" });
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Cancel");
		expect(await cancel.evaluate((button) => document.activeElement === button)).toBe(true);
		await page.keyboard.press("Enter");
		await dialog.waitFor({ state: "detached" });

		await page.locator(".gx-br-result").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier" }).click();
		await retry.waitFor();
		await page.waitForTimeout(350);
		await retry.focus();
		await page.keyboard.press("Enter");
		await dialog.locator('button[aria-disabled="true"]').and(retry).waitFor();
		await cancel.focus();
		expect(await cancel.evaluate((button) => document.activeElement === button)).toBe(true);
		cancelKept.resolve();
		await select.waitFor();
		expect(await cancel.evaluate((button) => document.activeElement === button)).toBe(true);
	} finally {
		failed.resolve();
		recovered.resolve();
		emptyRecovered.resolve();
		cancelKept.resolve();
		await browser.close();
		server.stop(true);
	}
});
