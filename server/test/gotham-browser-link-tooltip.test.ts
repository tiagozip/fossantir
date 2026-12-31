import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("linked objects expose full names and keyboard disclosure state in overview and links views", async () => {
	const built = await Bun.build({
		entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname],
		target: "browser",
		minify: false,
	});
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const title = "An exceptionally long linked object title that cannot fit in a narrow lane";
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Sample", body: "Text", annotations: [{ id: "ann", start: 0, end: 4, text: "Text", links: [{ type: "entity", pk: "one", title }] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "entity", displayName: "Entity", primaryKey: "id", properties: {} }] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 720, height: 600 } });
		await page.goto(`http://127.0.0.1:${server.port}/`);
		const link = page.locator(".gx-br-objlink");
		const selectedTab = page.locator('.gx-br-tabs .bp6-tab[aria-selected="true"]');
		await selectedTab.waitFor();
		expect(await selectedTab.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(68, 103, 143)");
		await selectedTab.hover();
		expect(await selectedTab.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(68, 103, 143)");
		await selectedTab.focus();
		expect(await selectedTab.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(68, 103, 143)");
		await link.waitFor();
		expect(await link.getAttribute("title")).toBe(title);
		for (const action of [link, page.locator(".gx-br-viewall")]) {
			expect(await action.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(68, 103, 143)");
			await action.hover();
			expect(await action.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(68, 103, 143)");
			await action.focus();
			expect(await action.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(68, 103, 143)");
		}
		expect(await page.locator(".gx-br-viewall .bp6-icon").evaluate((element) => getComputedStyle(element).color)).toBe("rgb(68, 103, 143)");
		const overviewBounds = await link.evaluate((element) => {
			const text = element.querySelector<HTMLElement>(".bp6-button-text");
			const grid = element.closest<HTMLElement>(".gx-br-grid");
			if (!text || !grid) throw new Error("Missing linked object row");
			return { rows: getComputedStyle(grid).gridTemplateColumns.split(" ").length, scroll: grid.scrollWidth, width: grid.clientWidth, labelScroll: text.scrollWidth, labelWidth: text.clientWidth };
		});
		expect(overviewBounds.rows).toBe(1);
		expect(overviewBounds.scroll).toBeLessThanOrEqual(overviewBounds.width);
		expect(overviewBounds.labelScroll).toBeGreaterThan(overviewBounds.labelWidth);
		await page.locator(".gx-br-viewall").click();
		await link.waitFor();
		expect(await selectedTab.textContent()).toMatch(/^Links/);
		expect(await selectedTab.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(68, 103, 143)");
		expect(await page.getByRole("tab", { name: "Overview", exact: true }).evaluate((element) => getComputedStyle(element).color)).toBe("rgb(28, 33, 39)");
		expect(await link.getAttribute("title")).toBe(title);
		expect(await link.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(68, 103, 143)");
		const linksBounds = await link.evaluate((element) => {
			const text = element.querySelector<HTMLElement>(".bp6-button-text");
			const grid = element.closest<HTMLElement>(".gx-br-grid");
			if (!text || !grid) throw new Error("Missing Links row");
			return { scroll: grid.scrollWidth, width: grid.clientWidth, labelScroll: text.scrollWidth, labelWidth: text.clientWidth };
		});
		expect(linksBounds.scroll).toBeLessThanOrEqual(linksBounds.width);
		expect(linksBounds.labelScroll).toBeGreaterThan(linksBounds.labelWidth);
		const group = page.locator(".gx-br-group-head");
		expect(await group.getAttribute("aria-expanded")).toBe("true");
		await group.focus();
		await page.keyboard.press("Enter");
		expect(await group.getAttribute("aria-expanded")).toBe("false");
		expect(await link.count()).toBe(0);
		await page.keyboard.press("Space");
		await link.waitFor();
		expect(await group.getAttribute("aria-expanded")).toBe("true");
		expect(await link.getAttribute("title")).toBe(title);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
