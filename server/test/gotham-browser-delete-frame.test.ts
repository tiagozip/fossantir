import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const title = `Report-${"unbroken".repeat(100)}`;

const withReader = async (run: (page: import("playwright").Page) => Promise<void>, populated = false, source?: string) => {
	const annotations = populated ? Array.from({ length: 120 }, (_, index) => ({ id: `tag${index}`, start: 0, end: 4, text: "Body", links: [{ type: "Supplier", pk: `s${index}`, title: `Supplier ${index}` }] })) : [];
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "document", title, body: "Body", ...(source ? { source } : {}), annotations }] });
			if (path === "/gotham/api/v1/documents/document") return Response.json({ id: "document", title, body: "Body", ...(source ? { source } : {}), annotations });
			if (path === "/gotham/api/v1/dossiers") return new Response("Unavailable", { status: 503 });
			if (path === "/gotham/api/v1/subscriptions") return Response.json({ data: [] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-objtitle").waitFor();
		await run(page);
	} finally {
		await browser.close();
		server.stop(true);
	}
};

test("keeps long-title deletion confirmation within desktop and narrow frames", () =>
	withReader(async (page) => {
		for (const width of [1171, 320]) {
			const height = width === 1171 ? 615 : 200;
			await page.setViewportSize({ width, height });
			await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions", exact: true }).click();
			await page.getByRole("menuitem", { name: "Delete document", exact: true }).click();
			const dialog = page.getByRole("dialog");
			await dialog.waitFor();
			await page.locator(".bp6-dialog-container.bp6-overlay-enter-done").waitFor();
			const bounds = await dialog.evaluate((element) => {
				const paragraph = element.querySelector("p");
				if (!paragraph) throw new Error("Missing confirmation text");
				const frame = element.getBoundingClientRect();
				const footer = element.querySelector(".bp6-dialog-footer")?.getBoundingClientRect();
				const body = element.querySelector(".bp6-dialog-body");
				if (!footer || !body) throw new Error("Missing dialog body or footer");
				return { width: frame.width, bottom: frame.bottom, footerBottom: footer.bottom, paragraphWidth: paragraph.clientWidth, paragraphScroll: paragraph.scrollWidth, scrollable: body.scrollHeight > body.clientHeight };
			});
			expect(bounds.width).toBe(Math.min(500, width));
			expect(bounds.bottom).toBeLessThanOrEqual(height);
			expect(bounds.footerBottom).toBeLessThanOrEqual(bounds.bottom);
			if (width === 320) expect(bounds.scrollable).toBe(true);
			expect(bounds.paragraphScroll).toBeLessThanOrEqual(bounds.paragraphWidth);
			expect(await dialog.locator("p").textContent()).toContain(title);
			await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
			await dialog.waitFor({ state: "hidden" });
		}
	}),
);

test("keeps the reader avatar square and populated tabs reachable", () =>
	withReader(async (page) => {
		for (const width of [1171, 768, 640, 320]) {
			await page.setViewportSize({ width, height: 480 });
			await page.locator(".gx-br-cols").evaluate((element) => { element.scrollLeft = element.scrollWidth; });
			const avatar = await page.locator(".gx-br-avatar").boundingBox();
			expect([avatar?.width, avatar?.height]).toEqual([28, 28]);
			const tabs = page.locator(".gx-br-tabs");
			const tags = page.getByRole("tab", { name: /^Tags/ });
			const before = await tabs.evaluate((element) => ({ width: element.clientWidth, content: element.scrollWidth }));
			await tags.scrollIntoViewIfNeeded();
			const tabRight = await tags.evaluate((element) => element.getBoundingClientRect().right);
			const barRight = await tabs.evaluate((element) => element.getBoundingClientRect().right);
			expect(tabRight).toBeLessThanOrEqual(barRight);
			await tags.click();
			expect(await tags.getAttribute("aria-selected")).toBe("true");
			if (width >= 768) {
				expect(before.content).toBe(before.width);
			} else {
				expect(await tabs.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
			}
			await page.getByRole("tab", { name: "Overview", exact: true }).scrollIntoViewIfNeeded();
			await page.getByRole("tab", { name: "Overview", exact: true }).click();
		}
	}, true),
);

test("registers the reader header, tab seam and Overview inset at native size", () =>
	withReader(async (page) => {
		const geometry = await page.evaluate(() => {
			const box = (selector: string) => {
				const element = document.querySelector(selector);
				if (!element) throw new Error(`Missing ${selector}`);
				const { x, y, width, height } = element.getBoundingClientRect();
				return { x, y, width, height };
			};
			return {
				header: box(".gx-br-objhead"),
				tabs: box(".gx-br-tabs"),
				pane: box(".gx-br-pane"),
				left: box(".gx-br-colL"),
				right: box(".gx-br-colR"),
			};
		});
		expect(geometry.header).toEqual({ x: 378, y: 42, width: 787, height: 34 });
		expect(geometry.tabs).toEqual({ x: 378, y: 76, width: 787, height: 21 });
		expect(await page.locator(".gx-br-tabs").evaluate((element) => getComputedStyle(element).borderBottomColor)).toBe("rgb(227, 226, 232)");
		expect(geometry.pane).toEqual({ x: 378, y: 97, width: 787, height: 518 });
		expect(geometry.left.y).toBe(104);
		expect(geometry.right.y).toBe(104);
		await page.getByRole("tab", { name: "Document", exact: true }).click();
		expect(await page.locator(".gx-br-pane").evaluate((element) => element.getBoundingClientRect().top)).toBe(97);
	}),
);

test("keeps compact reader and sort menus scrollable by keyboard", () =>
	withReader(async (page) => {
		for (const height of [200, 160]) {
			await page.setViewportSize({ width: 320, height });
			for (const reader of [true, false]) {
				await page.locator(".gx-br-cols").evaluate((element, right) => { element.scrollLeft = right ? element.scrollWidth : 0; }, reader);
				const trigger = reader ? page.locator(".gx-br-objhead").getByRole("button", { name: "Actions", exact: true }) : page.locator(".gx-br-sortby");
				await trigger.focus();
				await page.keyboard.press("Enter");
				const menu = page.locator(reader ? ".gx-br-reader-menu .bp6-menu" : ".gx-br-sort-menu .bp6-menu");
				await menu.waitFor();
				await page.waitForTimeout(200);
				const first = menu.getByRole(reader ? "menuitem" : "menuitemradio").first();
				await first.focus();
				await page.keyboard.press("End");
				expect(await menu.evaluate((element) => {
					const bounds = element.getBoundingClientRect();
					const active = document.activeElement?.getBoundingClientRect();
					return bounds.top >= 0 && bounds.bottom <= innerHeight && bounds.left >= 0 && bounds.right <= innerWidth && !!active && active.top >= bounds.top && active.bottom <= bounds.bottom;
				})).toBe(true);
				await page.keyboard.press("Home");
				expect(await first.evaluate((element) => document.activeElement === element)).toBe(true);
				await page.keyboard.press("Escape");
				await menu.waitFor({ state: "hidden" });
				expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
			}
		}
	}),
);

test("keeps populated annotation search options inside compact frames", () =>
	withReader(async (page) => {
		await page.route((url) => url.pathname === "/api/v2/ontologies/fossantir/objectTypes", (route) => route.fulfill({ json: { data: [{ apiName: "Supplier", displayName: "Supplier", primaryKey: "id", titleProperty: "name", properties: {} }] } }));
		await page.route((url) => url.pathname === "/api/v2/ontologies/fossantir/objects/Supplier/search", (route) => route.fulfill({ json: { data: Array.from({ length: 12 }, (_, index) => ({ __apiName: "Supplier", __primaryKey: `supplier${index}`, name: `Supplier ${index}` })) } }));
		await page.reload();
		for (const height of [615, 200, 160]) {
			await page.setViewportSize({ width: height === 615 ? 1171 : 320, height });
			await page.locator(".gx-br-cols").evaluate((element) => { element.scrollLeft = element.scrollWidth; });
			await page.getByRole("button", { name: "Tag object", exact: true }).first().click();
			const input = page.getByRole("combobox", { name: "Search objects to link" });
			await input.fill("Sup");
			const menu = page.locator(".gx-br-object-menu .gx-search-menu");
			await menu.getByRole("option").last().waitFor();
			for (const key of ["ArrowUp", "ArrowDown"]) {
				await page.keyboard.press(key);
				await page.waitForTimeout(200);
				expect(await menu.evaluate((element) => {
					const frame = element.getBoundingClientRect();
					const option = element.querySelector('[aria-selected="true"]')?.getBoundingClientRect();
					return frame.top >= 0 && frame.bottom <= innerHeight && !!option && option.top >= frame.top && option.bottom <= frame.bottom;
				})).toBe(true);
			}
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "hidden" });
			await page.keyboard.press("Escape");
			await input.waitFor({ state: "hidden" });
		}
	}, true),
);

test("keeps Add to dossier inside desktop and compact frames", () =>
	withReader(async (page) => {
		await page.locator(".gx-br-result").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add to dossier", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Add to dossier" });
		await dialog.waitFor();
		await dialog.getByRole("alert").waitFor();
		await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; }" });
		for (const [width, height] of [[1171, 615], [320, 200], [320, 160]] as const) {
			await page.setViewportSize({ width, height });
			const bounds = await dialog.evaluate((element) => {
				const frame = element.getBoundingClientRect();
				const footer = element.querySelector(".bp6-dialog-footer")?.getBoundingClientRect();
				if (!footer) throw new Error("Missing dialog footer");
				return { width: frame.width, bottom: frame.bottom, footerBottom: footer.bottom };
			});
			expect(bounds.width).toBeLessThanOrEqual(width);
			expect(bounds.bottom).toBeLessThanOrEqual(height);
			expect(bounds.footerBottom).toBeLessThanOrEqual(bounds.bottom);
		}
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await dialog.waitFor({ state: "hidden" });
	}, false, "Supplier/north"),
);

test("keeps both Overview lanes inside the reader pane at native and narrow widths", () =>
	withReader(async (page) => {
		for (const width of [1171, 768, 640, 320]) {
			await page.setViewportSize({ width, height: 480 });
			await page.locator(".gx-br-cols").evaluate((element) => { element.scrollLeft = element.scrollWidth; });
			const pane = await page.locator(".gx-br-pane").evaluate((element) => ({ width: element.clientWidth, content: element.scrollWidth }));
			expect(pane.content).toBeLessThanOrEqual(pane.width);
			const left = await page.locator(".gx-br-colL").boundingBox();
			const right = await page.locator(".gx-br-colR").boundingBox();
			if (!left || !right) throw new Error("Missing Overview lanes");
			if (width === 1171) {
				expect(Math.round(left.x)).toBe(385);
				expect(Math.round(right.x)).toBe(777);
				expect(right.y).toBe(left.y);
			} else {
				expect(right.y).toBeGreaterThan(left.y);
				expect(Math.round(right.x)).toBe(Math.round(left.x));
			}
		}
	}, true),
);
