import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("preserves Dossier search borders and focus in forced colors", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/../../web/gotham/main.tsx`], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const ownCss = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const blueprint = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();
	const report = { id: "report", title: "Short", objects: ["inv_people/p1"], content: [{ type: "p", spans: [{ text: "Example" }] }] };
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${ownCss}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path === "/gotham/api/users/me") return Response.json({ id: "u1", username: "admin", displayName: "Admin", initials: "A", isAdmin: true });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === "/gotham/api/v1/dossiers/report") return Response.json(report);
			if (path === "/api/v2/ontologies/fossantir/objects/inv_people/p1") return Response.json({ __apiName: "inv_people", __primaryKey: "p1", name: "Ada Lovelace" });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1165, height: 701 }, forcedColors: "active" });
		await page.goto(`${server.url}workspace/dossier?dossier=report`);
		await page.locator(".gx-ds-doc").waitFor();

		const searchBar = page.locator(".gx-bar-search");
		expect(await searchBar.evaluate((el) => getComputedStyle(el).borderTopColor)).not.toBe("rgba(0, 0, 0, 0)");
		const separators = await page.locator(".gx-ds-sep").evaluateAll((elements) => elements.map((el) => ({ border: getComputedStyle(el).borderLeftWidth, width: el.getBoundingClientRect().width })));
		expect(separators.length).toBeGreaterThan(0);
		for (const separator of separators) expect(separator).toEqual({ border: "1px", width: 1 });
		const searchInput = searchBar.getByRole("textbox", { name: "Search" });
		await searchInput.focus();
		const barSearchFocus = await page.locator(".gx-bar-search").evaluate((el) => {
			const style = getComputedStyle(el);
			return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
		});
		expect(barSearchFocus.outlineStyle).not.toBe("none");
		expect(barSearchFocus.outlineWidth).not.toBe("0px");

		await page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Insert", exact: true }).click();
		const insertInput = page.getByPlaceholder("Search objects to mention");
		await insertInput.waitFor();
		await insertInput.focus();
		const inputStyles = (el: HTMLElement) => {
			const group = el.closest(".bp6-input-group");
			if (!group) throw new Error("Missing search input group");
			return { border: getComputedStyle(el).borderTopWidth, outline: getComputedStyle(group).outlineWidth };
		};
		expect(await insertInput.evaluate(inputStyles)).toEqual({ border: "1px", outline: "2px" });
		const insertEdge = await page.locator(".gx-ds-insert-portal .bp6-popover").evaluate((el) => {
			const style = getComputedStyle(el);
			return `${style.outlineWidth} ${style.outlineStyle}`;
		});
		expect(insertEdge).toBe("1px solid");
		await page.keyboard.press("Escape");
		await page.locator(".gx-ds-doc").click();
		await page.keyboard.press("Control+A");
		await page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Add link" }).click();
		const linkPopover = page.locator(".gx-ds-link-portal .bp6-popover");
		await linkPopover.waitFor();
		expect(await linkPopover.evaluate((el) => `${getComputedStyle(el).outlineWidth} ${getComputedStyle(el).outlineStyle}`)).toBe("1px solid");
		await page.keyboard.press("Escape");
		await linkPopover.waitFor({ state: "hidden" });

		const linkedButton = page.getByRole("button", { name: "Linked objects 1" });
		await linkedButton.click();
		const toggleCheck = () => {
			const on = document.querySelector(".gx-ds-toolbar .gx-ds-tool.gx-on");
			const off = document.querySelector(".gx-ds-toolbar .gx-ds-tool:not(.gx-on):not(:disabled)");
			if (!on || !off) throw new Error("Missing toolbar toggle buttons");
			const canvas = getComputedStyle(document.body).backgroundColor;
			const onStyle = getComputedStyle(on);
			const offStyle = getComputedStyle(off);
			const visibleBg = (bg: string) => bg !== "rgba(0, 0, 0, 0)" && bg !== canvas;
			return {
				onHasAccentFill: visibleBg(onStyle.backgroundColor),
				onBorder: `${onStyle.borderTopWidth} ${onStyle.borderTopStyle} ${onStyle.borderTopColor}`,
				offBorder: `${offStyle.borderTopWidth} ${offStyle.borderTopStyle} ${offStyle.borderTopColor}`,
				onOutline: `${onStyle.outlineWidth} ${onStyle.outlineStyle}`,
				offOutline: `${offStyle.outlineWidth} ${offStyle.outlineStyle}`,
			};
		};
		const hoveredToggle = await page.evaluate(toggleCheck);
		expect(hoveredToggle.onHasAccentFill || hoveredToggle.onBorder !== hoveredToggle.offBorder || hoveredToggle.onOutline !== hoveredToggle.offOutline).toBe(true);
		await linkedButton.evaluate((el) => (el as HTMLElement).blur());
		await page.mouse.move(0, 0);
		const toggleStyles = await page.evaluate(toggleCheck);
		expect(toggleStyles.onHasAccentFill || toggleStyles.onBorder !== toggleStyles.offBorder || toggleStyles.onOutline !== toggleStyles.offOutline).toBe(true);
		const panelInput = page.getByPlaceholder("Link an object");
		await panelInput.waitFor();
		await panelInput.focus();
		expect(await panelInput.evaluate(inputStyles)).toEqual({ border: "1px", outline: "2px" });
		await page.keyboard.press("Tab");
		const firstRowFocus = await page.evaluate(() => {
			const list = document.querySelector(".gx-ds-panel-list");
			const open = document.querySelector(".gx-ds-obj-open");
			if (!list || !open) throw new Error("Missing linked object row");
			const listRect = list.getBoundingClientRect();
			const openRect = open.getBoundingClientRect();
			const style = getComputedStyle(open);
			const extent = Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
			return { listTop: listRect.top, focusTop: openRect.top - extent, activeIsOpen: document.activeElement === open };
		});
		expect(firstRowFocus.activeIsOpen).toBe(true);
		expect(firstRowFocus.focusTop).toBeGreaterThanOrEqual(firstRowFocus.listTop);
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
