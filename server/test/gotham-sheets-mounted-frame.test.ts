import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("mounted Sheets keeps its tabs, table filters and footer reachable across frame sizes", async () => {
	const scratch = await mkdtemp(join(root, ".sheets-mounted-frame-"));
	let browser: Browser | undefined;
	let server: ReturnType<typeof Bun.serve> | undefined;
	try {
		const entry = join(scratch, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(join(root, "node_modules/react/index.js"))}; import { createRoot } from ${JSON.stringify(join(root, "node_modules/react-dom/client.js"))}; import { Sheets } from ${JSON.stringify(join(root, "web/gotham/sheets.tsx"))}; import ${JSON.stringify(join(root, "web/gotham/gotham.css"))}; createRoot(document.getElementById("root")).render(<Sheets />);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		expect(build.success).toBe(true);
		const js = await build.outputs.find((o) => o.path.endsWith(".js"))!.text();
		const css = `${await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await build.outputs.find((o) => o.path.endsWith(".css"))!.text()}`;
		const html = '<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>';
		const objects = Array.from({ length: 220 }, (_, i) => ({ __apiName: "assets", __primaryKey: String(i), name: `Asset ${String(i).padStart(2, "0")}`, region: "North" }));
		const extraTypes = Array.from({ length: 60 }, (_, i) => ({ apiName: `type_${i}`, displayName: `Type ${i}`, primaryKey: "id", titleProperty: "name", properties: {} }));
		const writes: Record<string, unknown>[] = [];
		server = Bun.serve({
			port: 0,
			async fetch(req) {
				const path = new URL(req.url).pathname;
				if (path === "/fixture.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
				if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
				if (path === "/workspace/sheets") return new Response(html, { headers: { "content-type": "text/html" } });
				if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "assets", displayName: "Asset", pluralDisplayName: "Critical Infrastructure Security Assets And Fleet Inventory Monitoring Records", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } }, region: { dataType: { type: "string" } } } }, ...extraTypes] });
				if (path.includes("/objects/assets")) return Response.json({ data: objects });
				if (path.startsWith("/gotham/api/v1/sheets") && ["POST", "PUT"].includes(req.method)) {
					const body = await req.json();
					writes.push(body);
					return Response.json({ ...body, id: "frame-sheet", createdAt: "2026-11-29T12:00:00Z", updatedAt: "2026-11-29T12:00:00Z", updatedBy: "editor" });
				}
				if (path === "/gotham/api/users/resolve") return Response.json({ data: { editor: { id: "editor", displayName: "Alexandra Montgomery-Winchester", initials: "AM" } } });
				return Response.json({});
			},
		});
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(`http://127.0.0.1:${server.port}/workspace/sheets`);
		await page.locator(".gx-sh-table tbody tr:first-child").waitFor();
		const sidebarHeader = await page.locator(".gx-sh-side-head").boundingBox();
		await page.locator(".gx-sh-types .gx-sh-type").last().focus();
		const sidebarScroll = await page.locator(".gx-sh-types").evaluate((el) => el.scrollTop);
		expect(sidebarScroll).toBeGreaterThan(0);
		expect(await page.locator(".gx-sh-side-head").boundingBox()).toEqual(sidebarHeader);
		expect(await page.locator(".gx-sh-wrap").evaluate((el) => el.scrollTop)).toBe(0);
		await page.locator(".gx-sh-wrap").evaluate((el) => { el.scrollTop = 260; });
		expect(await page.locator(".gx-sh-types").evaluate((el) => el.scrollTop)).toBe(sidebarScroll);
		expect(await page.locator(".gx-sh-side-head").boundingBox()).toEqual(sidebarHeader);
		await page.locator(".gx-sh-wrap").evaluate((el) => { el.scrollTop = 0; });
		await page.locator(".gx-sh-table tbody tr:first-child .bp6-control-indicator").click();
		expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(200);
		await page.getByRole("button", { name: "Set status" }).click();
		await page.getByRole("menuitem", { name: /^Reviewed(?:\s+2)?$/ }).click();
		await page.locator(".gx-sh-editor").waitFor();
		expect(writes).toHaveLength(1);
		expect(writes[0].statuses).toEqual({ "0": "Reviewed" });
		await page.locator(".gx-sh-wrap").evaluate((el) => {
			el.scrollTop = el.scrollHeight;
		});
		const more = page.getByRole("button", { name: "Show 20 more of 20" });
		const moreBounds = await page.evaluate(() => {
			const more = document.querySelector(".gx-sh-more")!.getBoundingClientRect();
			const pane = document.querySelector(".gx-sh-wrap")!.getBoundingClientRect();
			const foot = document.querySelector(".gx-sh-foot")!.getBoundingClientRect();
			return { inside: more.top >= pane.top && more.bottom <= pane.bottom + 1 && more.bottom <= foot.top + 1, width: more.width, paneWidth: pane.width };
		});
		expect(moreBounds.inside).toBe(true);
		expect(moreBounds.width).toBeLessThanOrEqual(moreBounds.paneWidth);
		await more.click();
		expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(220);
		await page.setViewportSize({ width: 900, height: 500 });
		const footer = await page.locator(".gx-sh-foot").evaluate((el) => {
			const r = el.getBoundingClientRect();
			return [...el.querySelectorAll("button")].map((b) => {
				const box = b.getBoundingClientRect();
				return { height: box.height, inside: box.left >= r.left && box.right <= r.right && box.bottom <= r.bottom };
			});
		});
		for (const button of footer) {
			expect(button.height).toBe(30);
			expect(button.inside).toBe(true);
		}
		await page.setViewportSize({ width: 320, height: 480 });
		expect((await page.locator(".gx-sh-main").boundingBox())!.width).toBeGreaterThanOrEqual(160);
		await page.getByRole("tab", { name: /Reviewed/ }).click();
		expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(1);
		await page.getByRole("tab", { name: /^All/ }).click();
		await page.getByRole("textbox", { name: "Filter title", exact: true }).fill("Asset 00");
		await page.getByRole("button", { name: "Clear filters" }).click();
		expect(await page.getByRole("textbox", { name: "Filter title", exact: true }).inputValue()).toBe("");
		await page.setViewportSize({ width: 900, height: 160 });
		await page.getByRole("textbox", { name: "Filter title", exact: true }).fill("Asset 00");
		await page.getByRole("button", { name: "Clear selection" }).click();
		expect(await page.getByRole("button", { name: "Set status" }).isDisabled()).toBe(true);
		for (const [width, height] of [[320, 160], [320, 340], [481, 340], [900, 340]]) {
			await page.setViewportSize({ width, height });
			const compact = await page.evaluate(() => {
				const body = document.querySelector(".gx-sh-body")!.getBoundingClientRect();
				const footer = document.querySelector(".gx-sh-foot")!.getBoundingClientRect();
				return { bodyHeight: body.height, bodyBottom: body.bottom, footerTop: footer.top };
			});
			expect(compact.bodyHeight).toBeGreaterThanOrEqual(140);
			expect(compact.bodyHeight).toBeLessThanOrEqual(160);
			expect(compact.bodyBottom).toBeLessThanOrEqual(compact.footerTop);
			await page.getByRole("textbox", { name: "Filter title", exact: true }).fill("Asset 01");
			await page.getByRole("button", { name: "Clear filters" }).click();
			expect(await page.getByRole("textbox", { name: "Filter title", exact: true }).inputValue()).toBe("");
		}
		await page.setViewportSize({ width: 1920, height: 1080 });
		await page.locator(".gx-sh-wrap").evaluate((el) => {
			el.scrollTop = 260;
		});
		const desktop = await page.evaluate(() => {
			const header = document.querySelector(".gx-sh-table thead tr:first-child th")!.getBoundingClientRect();
			const filter = document.querySelector(".gx-sh-table thead tr.gx-sh-filters th")!.getBoundingClientRect();
			const pane = document.querySelector(".gx-sh-wrap")!.getBoundingClientRect();
			return {
				sideWidth: document.querySelector(".gx-sh-side")!.getBoundingClientRect().width,
				footerHeight: document.querySelector(".gx-sh-foot")!.getBoundingClientRect().height,
				frameHeight: document.querySelector(".gx-sh-frame")!.getBoundingClientRect().height,
				headerTop: header.top,
				headerBottom: header.bottom,
				filterTop: filter.top,
				paneTop: pane.top,
			};
		});
		expect(desktop.sideWidth).toBe(260);
		expect(desktop.footerHeight).toBe(48);
		expect(desktop.frameHeight).toBe(1056);
		expect(desktop.headerTop).toBeCloseTo(desktop.paneTop, 1);
		expect(desktop.filterTop).toBeCloseTo(desktop.headerBottom, 1);
		await page.setViewportSize({ width: 320, height: 480 });
		await page.locator(".gx-sh-editor").evaluate((el) => {
			for (const node of el.childNodes) {
				if (node.nodeType === Node.TEXT_NODE && node.textContent?.includes("Alexandra")) node.textContent = node.textContent.replace("Alexandra Montgomery-Winchester", "A".repeat(300));
			}
		});
		const attribution = await page.locator(".gx-sh-editor").evaluate((el) => {
			const footer = el.closest(".gx-sh-foot")!.getBoundingClientRect();
			const editor = el.getBoundingClientRect();
			return { footerRight: footer.right, editorRight: editor.right, text: el.textContent, documentWidth: document.documentElement.scrollWidth };
		});
		expect(attribution.text).toContain("A".repeat(300));
		expect(attribution.editorRight).toBeLessThanOrEqual(attribution.footerRight);
		expect(attribution.documentWidth).toBeLessThanOrEqual(320);
		await page.route("**/objects/assets**", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Unavailable" }) }));
		for (const [width, height] of [[320, 160], [320, 340], [481, 340]]) {
			await page.setViewportSize({ width, height });
			await page.goto(`http://127.0.0.1:${server.port}/workspace/sheets?type=assets`);
			const retry = page.getByRole("button", { name: "Try again" });
			await retry.waitFor();
			const pane = page.locator(".gx-sh-main");
			await pane.locator(".bp6-non-ideal-state-visual").scrollIntoViewIfNeeded();
			const iconBounds = await pane.locator(".bp6-non-ideal-state-visual").boundingBox();
			const bodyBounds = await page.locator(".gx-sh-body").boundingBox();
			expect(iconBounds?.y).toBeGreaterThanOrEqual(bodyBounds?.y ?? 0);
			await retry.scrollIntoViewIfNeeded();
			const retryBounds = await retry.boundingBox();
			const footerBounds = await page.locator(".gx-sh-foot").boundingBox();
			expect((retryBounds?.y ?? 0) + (retryBounds?.height ?? 0)).toBeLessThanOrEqual((footerBounds?.y ?? 0) + 1);
			await retry.click({ trial: true });
		}
		await page.setViewportSize({ width: 1920, height: 1080 });
		await page.locator(".gx-sh-main").evaluate((el) => { el.scrollTop = 0; });
		const errorCentering = await page.locator(".gx-sh-main").evaluate((el) => {
			const pane = el.getBoundingClientRect();
			const first = el.querySelector(".bp6-non-ideal-state-visual")?.getBoundingClientRect();
			const last = el.querySelector("button")?.getBoundingClientRect();
			return { topGap: (first?.top ?? 0) - pane.top, bottomGap: pane.bottom - (last?.bottom ?? 0), overflow: el.scrollHeight > el.clientHeight };
		});
		expect(errorCentering.topGap).toBeGreaterThan(0);
		expect(errorCentering.topGap).toBeCloseTo(errorCentering.bottomGap, 0);
		expect(errorCentering.overflow).toBe(false);
		await page.unroute("**/objects/assets**");
		await page.getByRole("button", { name: "Try again" }).click();
		await page.locator(".gx-sh-table tbody tr").first().waitFor();
		expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(200);
		await page.setViewportSize({ width: 320, height: 160 });
		const origin = `http://127.0.0.1:${server.port}/workspace/sheets`;
		const typesRoute = "**/objectTypes**";
		const objectsRoute = "**/objects/assets**";
		const assertPaneHeading = async (name: string) => {
			const heading = page.locator(".gx-sh-main").getByRole("heading", { name, exact: true });
			await heading.scrollIntoViewIfNeeded();
			const bounds = await heading.evaluate((el) => {
				const heading = el.getBoundingClientRect();
				const pane = el.closest(".gx-sh-main")?.getBoundingClientRect();
				return pane && { top: heading.top - pane.top, bottom: pane.bottom - heading.bottom };
			});
			expect(bounds?.top).toBeGreaterThanOrEqual(-1);
			expect(bounds?.bottom).toBeGreaterThanOrEqual(-1);
		};
		await page.route(typesRoute, (route) => route.fulfill({ status: 503, json: { message: "Unavailable" } }));
		await page.goto(origin);
		await assertPaneHeading("Could not load object types");
		await page.unroute(typesRoute);
		await page.route(typesRoute, (route) => route.fulfill({ json: { data: [] } }));
		await page.goto(origin);
		await assertPaneHeading("No object types");
		await page.unroute(typesRoute);
		await page.route(objectsRoute, (route) => route.fulfill({ json: { data: [] } }));
		await page.goto(`${origin}?type=assets`);
		await assertPaneHeading("No objects");
		await page.unroute(objectsRoute);
		const sheetRoute = "**/gotham/api/v1/sheets/frame-unavailable";
		const pendingSheet = Promise.withResolvers<void>();
		await page.route(sheetRoute, async (route) => {
			await pendingSheet.promise;
			await route.fulfill({ status: 503, json: { message: "Unavailable" } });
		});
		try {
			await page.goto(`${origin}?sheet=frame-unavailable`);
			await assertPaneHeading("Loading sheet");
		} finally {
			pendingSheet.resolve();
		}
		await assertPaneHeading("Could not load sheet");
		expect(errors).toEqual([]);
	} finally {
		try {
			await browser?.close();
		} finally {
			server?.stop(true);
			await rm(scratch, { recursive: true, force: true });
		}
	}
}, 240_000);
