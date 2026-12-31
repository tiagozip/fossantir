import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("color swatches and template placeholders remain distinguishable in forced-colors mode", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(build.outputs[0], { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers/template") {
				return Response.json({
					id: "template",
					title: "Template",
					template: true,
					objects: [],
					content: [{ type: "p", spans: [{ text: "Lead " }, { text: "Subject", placeholder: true }] }],
				});
			}
			if (path === "/gotham/api/v1/dossiers") return Response.json({ data: [{ id: "template", title: "Template", template: true, objects: [], updatedAt: "2026-11-01T00:00:00Z", content: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") {
				return Response.json({ data: [{ apiName: "inv_people", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: {} }] });
			}
			if (path === "/api/v2/ontologies/fossantir/objects/inv_people/P1") return Response.json({ __apiName: "inv_people", __primaryKey: "P1", name: "Elena Vance" });
			if (path === "/api/v2/ontologies/fossantir/objectTypes/inv_people/outgoingLinkTypes") {
				return Response.json({ data: [{ apiName: "offices", displayName: "Offices", objectTypeApiName: "inv_people" }] });
			}
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark bp6-focus-disabled"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1165, height: 701 } });
		await page.emulateMedia({ forcedColors: "active" });
		await page.goto(`${server.url}workspace/dossier?dossier=template`);
		const placeholder = page.locator(".gx-ds-placeholder");
		await placeholder.waitFor();
		const outline = await placeholder.evaluate((element) => {
			const style = getComputedStyle(element);
			return { style: style.outlineStyle, width: style.outlineWidth };
		});
		expect(outline).toEqual({ style: "dashed", width: "1px" });
		for (const label of ["Text color", "Highlight color"]) {
			await page.getByRole("button", { name: label, exact: true }).click();
			const palette = page.getByRole("group", { name: label, exact: true });
			await palette.waitFor();
			const fills = await palette.locator(".gx-ds-swatch").evaluateAll((elements) => elements.map((el) => getComputedStyle(el).backgroundColor));
			expect(fills).toHaveLength(6);
			expect(new Set(fills).size).toBe(6);
			await page.keyboard.press("Escape");
			await palette.waitFor({ state: "hidden" });
		}
		await page.getByRole("button", { name: "Insert", exact: true }).click();
		const mapsTab = page.getByRole("tab", { name: "Maps", exact: true });
		const graphsTab = page.getByRole("tab", { name: "Graphs", exact: true });
		await mapsTab.waitFor();
		const tabColors = (tab: typeof mapsTab) => tab.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
		const [mapsBg, mapsColor] = await tabColors(mapsTab);
		const [graphsBg, graphsColor] = await tabColors(graphsTab);
		expect(mapsColor).not.toBe(graphsColor);
		expect(mapsBg).not.toBe(graphsBg);
		await graphsTab.click();
		expect(await tabColors(graphsTab)).toEqual([mapsBg, mapsColor]);
		await page.emulateMedia({ forcedColors: "none" });
		expect(await tabColors(graphsTab)).toEqual(["rgb(229, 232, 235)", "rgb(28, 33, 39)"]);
		await page.emulateMedia({ forcedColors: "active" });
		await page.keyboard.press("Escape");
		await page.goto(`${server.url}workspace/dossier`);
		const filter = page.getByRole("textbox", { name: "Filter dossiers by title" });
		await filter.waitFor();
		expect(await filter.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("solid");
		await filter.focus();
		const focusRing = (selector: string) => page.locator(selector).evaluate((el) => {
			const style = getComputedStyle(el);
			return { style: style.outlineStyle, width: style.outlineWidth };
		});
		expect(await focusRing(".gx-dossier-home .bp6-input-group:focus-within")).toEqual({ style: "solid", width: "2px" });
		await page.getByRole("button", { name: "More ways to create" }).click();
		await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
		const search = page.getByRole("textbox", { name: "Search templates" });
		await search.waitFor();
		expect(await search.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("solid");
		await search.focus();
		expect(await focusRing(".gx-ds-templates .bp6-input-group:focus-within")).toEqual({ style: "solid", width: "2px" });
		await page.goto(`${server.url}workspace/dossier?object=inv_people/P1`);
		const overviewTab = page.getByRole("tab", { name: "Overview", exact: true });
		const officesTab = page.getByRole("tab", { name: /Offices/ });
		await officesTab.waitFor();
		const [overviewBg, overviewColor] = await tabColors(overviewTab);
		const [officesBg, officesColor] = await tabColors(officesTab);
		expect(overviewColor).not.toBe(officesColor);
		expect(overviewBg).not.toBe(officesBg);
		await officesTab.click();
		expect(await tabColors(officesTab)).toEqual([overviewBg, overviewColor]);
		expect(await officesTab.locator(".gx-oe-count").evaluate((el) => getComputedStyle(el).color)).toBe(overviewColor);
		await page.emulateMedia({ forcedColors: "none" });
		expect(await tabColors(officesTab)).toEqual(["rgb(45, 114, 210)", "rgb(255, 255, 255)"]);
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
