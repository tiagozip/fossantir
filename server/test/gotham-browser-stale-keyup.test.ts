import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("a key released after escape does not reopen the sort, bulk or type menus", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents")
				return Response.json({
					data: [
						{ id: "a", title: "Alpha", body: "Body text", annotations: [] },
						{ id: "b", title: "Beta", body: "Other text", annotations: [] },
					],
				});
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const triggers = {
			sort: page.locator(".gx-br-sortby"),
			bulk: page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }),
			type: page.getByRole("button", { name: "Pick types" }),
		};
		const keyword = page.getByRole("textbox", { name: "Keyword" });
		for (const trigger of Object.values(triggers)) {
			await keyword.focus();
			await page.keyboard.down("Space");
			await trigger.focus();
			await page.keyboard.down("Space");
			await page.keyboard.up("Space");
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			expect(await trigger.evaluate((element) => element.classList.contains("bp6-active"))).toBe(false);
		}
		for (const held of ["Space", "Enter"]) {
			for (const [name, trigger] of Object.entries(triggers)) {
				await trigger.focus();
				await page.keyboard.press("Enter");
				await page.waitForFunction((el: Element) => el.getAttribute("aria-expanded") === "true", await trigger.elementHandle());
				await page.waitForTimeout(350);
				await page.keyboard.down(held);
				await page.keyboard.press("Escape");
				await page.waitForFunction((el: Element) => el.getAttribute("aria-expanded") === "false", await trigger.elementHandle());
				await page.waitForTimeout(400);
				await page.keyboard.up(held);
				await page.waitForTimeout(400);
				expect(`${name}:${held}:${await trigger.getAttribute("aria-expanded")}`).toBe(`${name}:${held}:false`);
				expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
			}
		}
		for (const [name, trigger] of Object.entries(triggers)) {
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.waitForTimeout(300);
			expect(`${name}:${await trigger.getAttribute("aria-expanded")}`).toBe(`${name}:true`);
			await page.keyboard.press("Escape");
			await page.waitForTimeout(300);
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});

test("a key released after closing New document with escape does not reopen it", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	let documents: unknown[] = [{ id: "a", title: "Alpha", body: "Body text", annotations: [] }];
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: documents });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const dialog = page.getByRole("dialog", { name: "New document" });
		const check = async (trigger: ReturnType<typeof page.getByRole>) => {
			for (const held of ["Space", "Enter"]) {
				await trigger.focus();
				await page.keyboard.press("Enter");
				await dialog.waitFor();
				await page.waitForTimeout(350);
				await page.keyboard.down(held);
				await page.keyboard.press("Escape");
				await dialog.waitFor({ state: "detached" });
				await page.waitForTimeout(300);
				await page.keyboard.up(held);
				await page.waitForTimeout(400);
				expect(`${held}:${await dialog.count()}`).toBe(`${held}:0`);
			}
			await trigger.focus();
			await page.keyboard.press("Enter");
			await dialog.waitFor();
			await page.keyboard.press("Escape");
			await dialog.waitFor({ state: "detached" });
		};
		await check(page.locator(".gx-br-results-head, .gx-br").getByRole("button", { name: "New document", exact: true }).first());
		documents = [];
		await page.reload();
		await page.getByRole("heading", { name: "No documents", exact: true }).waitFor();
		await check(page.locator(".gx-br-view").getByRole("button", { name: "New document", exact: true }));
	} finally {
		await browser.close();
		server.stop(true);
	}
});
