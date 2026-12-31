import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("places empty Remove from list focus on Cancel and restores Create list focus after a failed submit", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const gate = Promise.withResolvers<void>();
	const secondGate = Promise.withResolvers<void>();
	let writes = 0;
	let fail = true;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "Alpha", body: "Body", annotations: [] }] });
			if (path === "/gotham/api/v1/lists" && request.method === "POST") {
				writes++;
				if (writes === 1) await gate.promise;
				if (writes === 2) await secondGate.promise;
				if (fail) return Response.json({}, { status: 503 });
				return Response.json({ id: "l1", title: "Draft list", members: [] });
			}
			if (path === "/gotham/api/v1/lists") return Response.json({ data: [] });
			if (path.startsWith("/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const trigger = page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true });
		await trigger.focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-br-bulk-menu").getByRole("menuitem", { name: "Remove from list" }).click();
		const removeDialog = page.getByRole("dialog", { name: "Remove from list" });
		await removeDialog.getByText("No lists yet.").waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Cancel", undefined, { timeout: 4000 });
		expect(await removeDialog.getByRole("button", { name: "Cancel" }).evaluate((el) => document.activeElement === el)).toBe(true);
		await page.keyboard.press("Enter");
		await removeDialog.waitFor({ state: "detached" });

		await trigger.click();
		await page.locator(".gx-br-bulk-menu").getByRole("menuitem", { name: "Add all objects to new list" }).click();
		const newDialog = page.getByRole("dialog", { name: "New list" });
		const field = newDialog.getByRole("textbox", { name: "List name" });
		await field.fill("Draft list");
		const create = newDialog.getByRole("button", { name: "Create list", exact: true });
		await create.focus();
		expect(await create.evaluate((el) => document.activeElement === el)).toBe(true);
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector(".bp6-dialog-footer .bp6-loading"));
		gate.resolve();
		await newDialog.getByRole("alert").waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Create list", undefined, { timeout: 4000 });
		expect(await create.evaluate((el) => document.activeElement === el)).toBe(true);
		await page.keyboard.press("Enter");
		await field.focus();
		secondGate.resolve();
		await newDialog.getByRole("alert").waitFor();
		expect(await field.evaluate((el) => document.activeElement === el)).toBe(true);
		fail = false;
		await create.click();
		await newDialog.waitFor({ state: "detached" });
		expect(writes).toBe(3);
	} finally {
		gate.resolve();
		secondGate.resolve();
		await browser.close();
		server.stop(true);
	}
});
