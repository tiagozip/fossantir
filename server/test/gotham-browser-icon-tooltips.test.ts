import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("names icon-only toolbar buttons in a hover tooltip without moving them", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const own = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !own) throw new Error("Missing Browser fixture assets");
	const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
	const shell = await Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text();
	const css = core + shell + (await own.text());
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Sample", body: "Text", annotations: [{ id: "note", start: 0, end: 4, text: "Text", links: [] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const tip = page.locator(".bp6-tooltip");
		for (const name of ["New document", "Clear filters"]) {
			const button = page.getByRole("button", { name, exact: true });
			await button.waitFor();
			const box = await button.boundingBox();
			const head = await button.evaluate((el) => {
				const row = el.closest(".gx-br-filters-head, .gx-br-head, .gx-toolbar, div") as HTMLElement;
				const wrap = el.parentElement as HTMLElement;
				return { height: row.getBoundingClientRect().height, align: getComputedStyle(wrap).display, wrap: wrap.getBoundingClientRect().height, own: el.getBoundingClientRect().height };
			});
			expect(["flex", "inline-flex"]).toContain(head.align);
			expect(head.wrap).toBe(head.own);
			expect(box?.height).toBeLessThanOrEqual(head.height);
			await button.focus();
			await page.waitForTimeout(700);
			expect(await tip.count()).toBe(0);
			await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2);
			await tip.waitFor({ timeout: 10000 });
			expect((await tip.textContent())?.trim()).toBe(name);
			expect(await tip.evaluate((el) => el.classList.contains("bp6-compact"))).toBe(true);
			expect(await tip.evaluate((el) => el.classList.contains("gx-br-tooltip"))).toBe(true);
			expect(await tip.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
			await page.mouse.move(600, 400);
			await tip.waitFor({ state: "detached", timeout: 10000 });
		}
		const before = await page.getByRole("button", { name: "Clear filters", exact: true }).boundingBox();
		expect(before?.width).toBe(24);
		await page.getByRole("button", { name: "New document", exact: true }).hover();
		await tip.waitFor();
		await page.emulateMedia({ forcedColors: "active" });
		expect(await tip.locator(".bp6-popover-content").evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
		expect(await tip.locator(".bp6-popover-content").evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("1px");
		await page.emulateMedia({ forcedColors: "none" });
		await page.mouse.move(600, 400);
		await tip.waitFor({ state: "detached" });
		for (const name of ["Delete annotation", "Cancel tagging"]) {
			if (name === "Cancel tagging") await page.getByRole("button", { name: "Tag object", exact: true }).click();
			const button = page.getByRole("button", { name, exact: true });
			const box = await button.boundingBox();
			await button.focus();
			await page.waitForTimeout(500);
			expect(await tip.count()).toBe(0);
			await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2);
			await tip.waitFor({ timeout: 10000 });
			expect((await tip.textContent())?.trim()).toBe(name);
			await page.mouse.move(600, 400);
			await tip.waitFor({ state: "detached", timeout: 10000 });
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
