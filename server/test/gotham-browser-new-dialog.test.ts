import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps the new document dialog and its actions inside short viewports", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.getByRole("heading", { name: "No documents", exact: true }).waitFor();
		const empty = await page.locator(".gx-br-list > .gx-br-empty").evaluate((element) => {
			const parent = element.parentElement;
			if (!parent) throw new Error("Missing result list");
			const style = getComputedStyle(element);
			return { display: style.display, leftPadding: style.paddingLeft, top: element.getBoundingClientRect().top, listTop: parent.getBoundingClientRect().top };
		});
		expect(empty.display).toBe("block");
		expect(empty.leftPadding).toBe("12px");
		expect(empty.top).toBeGreaterThanOrEqual(empty.listTop);
		await page.locator(".gx-br-top").getByRole("button", { name: "New document" }).click();
		const dialog = page.getByRole("dialog", { name: "New document" });
		const title = dialog.getByRole("textbox", { name: "Title" });
		const text = dialog.getByRole("textbox", { name: "Document text" });
		const create = dialog.getByRole("button", { name: "Create", exact: true });
		await title.fill("Short viewport");
		await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; }" });
		await page.waitForTimeout(200);
		for (const viewport of [{ width: 1171, height: 615 }, { width: 320, height: 340 }, { width: 240, height: 240 }, { width: 320, height: 160 }]) {
			await page.setViewportSize(viewport);
			const bounds = await dialog.boundingBox();
			const action = await create.boundingBox();
			if (!bounds || !action) throw new Error("Missing dialog bounds");
			expect(bounds.x).toBeGreaterThanOrEqual(0);
			expect(bounds.y).toBeGreaterThanOrEqual(0);
			expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
			expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
			expect(action.y + action.height).toBeLessThanOrEqual(viewport.height);
			expect(action.y + action.height).toBeLessThanOrEqual(bounds.y + bounds.height);
			await text.fill("Draft body");
			expect(await text.inputValue()).toBe("Draft body");
		}
		await page.keyboard.press("Escape");
		await page.setViewportSize({ width: 1171, height: 615 });
		await page.route("**/gotham/api/v1/documents", (route) => route.fulfill({ json: { data: [{ id: "doc", title: "Status test", body: "Text", annotations: [] }] } }));
		const release = Promise.withResolvers<void>();
		await page.route("**/gotham/api/v1/documents/doc", async (route) => {
			await release.promise;
			await route.fulfill({ status: 503, json: {} });
		});
		try {
			await page.reload();
			await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions", exact: true }).click();
			await page.getByRole("menuitem", { name: "Save", exact: true }).click();
			const pending = page.locator(".gx-br-frame > output");
			await pending.waitFor();
			expect(await pending.evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("12px");
			release.resolve();
			const failure = page.locator(".gx-br-frame > [role=alert]");
			await failure.waitFor();
			expect(await failure.evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("12px");
			expect(await failure.evaluate((element) => getComputedStyle(element).marginBottom)).toBe("0px");
		} finally {
			release.resolve();
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
