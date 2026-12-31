import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("uses compact profile links body, group headings and footer without changing document cards", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const longGroup = "UnbrokenGroupHeading".repeat(12);
	const longOrg = "UnbrokenOrganizationTitle".repeat(12);
	const personType = { apiName: "person", displayName: "Person", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } };
	const orgType = { apiName: "org", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } };
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") {
				return Response.json({
					data: [
						{ id: "pdoc", title: "Ada Stone", source: "person/p1", body: "Ada Stone", annotations: [] },
						{ id: "plain", title: "Field note", body: "Plain note body", annotations: [{ id: "a1", start: 0, end: 5, text: "Plain", links: [{ type: "org", pk: "o1", title: "North Desk" }] }] },
					],
				});
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [personType, orgType] });
			if (path === "/api/v2/ontologies/fossantir/objects/person/p1") return Response.json({ __apiName: "person", __primaryKey: "p1", name: "Ada Stone" });
			if (path === "/api/v2/ontologies/fossantir/objectTypes/person/outgoingLinkTypes") {
				return Response.json({
					data: [
						{ apiName: "organizations", displayName: "Organization", objectTypeApiName: "org" },
						{ apiName: "overflow", displayName: longGroup, objectTypeApiName: "org" },
					],
				});
			}
			if (path.includes("/links/organizations")) {
				return Response.json({
					data: Array.from({ length: 7 }, (_, i) => ({ __apiName: "org", __primaryKey: `o${i}`, name: `Unit ${i + 1}` })),
					nextPageToken: "page-2",
				});
			}
			if (path.includes("/links/overflow")) {
				return Response.json({ data: [{ __apiName: "org", __primaryKey: "ox", name: longOrg }] });
			}
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark" style="margin:0;height:100vh"><div id="root" style="height:100%"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-profile-links .gx-br-objlink").first().waitFor();
		const measureProfile = () =>
			page.locator(".gx-br-profile-links").evaluate((card) => {
				const body = card.querySelector<HTMLElement>(".gx-br-card-body");
				const group = card.querySelector<HTMLElement>(".gx-br-group-head");
				const chevron = group?.querySelector("svg");
				const grid = card.querySelector<HTMLElement>(".gx-br-grid");
				const link = card.querySelector<HTMLElement>(".gx-br-objlink");
				const icon = link?.querySelector("svg");
				const viewAll = card.querySelector<HTMLElement>(".gx-br-viewall");
				const arrow = viewAll?.querySelector("svg");
				const longHead = card.querySelectorAll<HTMLElement>(".gx-br-group-head")[1];
				const longLink = card.querySelectorAll<HTMLElement>(".gx-br-objlink").item(card.querySelectorAll(".gx-br-objlink").length - 1);
				if (!body || !group || !chevron || !grid || !link || !icon || !viewAll || !arrow || !longHead || !longLink) throw new Error("Missing profile links elements");
				return {
					bodyPaddingLeft: getComputedStyle(body).paddingLeft,
					groupFont: getComputedStyle(group).fontSize,
					chevronWidth: Math.round(chevron.getBoundingClientRect().width),
					lanes: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
					linkFont: getComputedStyle(link).fontSize,
					linkHeight: Math.round(link.getBoundingClientRect().height),
					iconWidth: Math.round(icon.getBoundingClientRect().width),
					viewAllFont: getComputedStyle(viewAll).fontSize,
					arrowWidth: Math.round(arrow.getBoundingClientRect().width),
					cardOverflow: card.scrollWidth > card.clientWidth,
					longHeadOverflow: longHead.getBoundingClientRect().right > card.getBoundingClientRect().right + 1,
					longLinkOverflow: longLink.getBoundingClientRect().right > card.getBoundingClientRect().right + 1,
					longHeadTitle: longHead.title.startsWith("UnbrokenGroupHeading"),
					longLinkTitle: longLink.title.startsWith("UnbrokenOrganizationTitle"),
				};
			});
		const desktop = await measureProfile();
		expect(desktop).toEqual({
			bodyPaddingLeft: "6px",
			groupFont: "11px",
			chevronWidth: 10,
			lanes: 3,
			linkFont: "11px",
			linkHeight: 20,
			iconWidth: 12,
			viewAllFont: "11px",
			arrowWidth: 12,
			cardOverflow: false,
			longHeadOverflow: false,
			longLinkOverflow: false,
			longHeadTitle: true,
			longLinkTitle: true,
		});
		await page.emulateMedia({ forcedColors: "active" });
		expect(await measureProfile()).toEqual(desktop);
		await page.emulateMedia({ forcedColors: "none" });
		await page.setViewportSize({ width: 320, height: 615 });
		const narrow = await page.locator(".gx-br-profile-links").evaluate((card) => ({ overflow: card.scrollWidth > card.clientWidth }));
		expect(narrow.overflow).toBe(false);
		await page.setViewportSize({ width: 1171, height: 615 });
		await page.locator(".gx-br-profile-links .gx-br-viewall").click();
		await page.locator(".gx-br-loadmore").waitFor();
		const loadMore = await page.locator(".gx-br-loadmore").evaluate((el) => ({ fontSize: getComputedStyle(el).fontSize, height: Math.round(el.getBoundingClientRect().height) }));
		expect(loadMore).toEqual({ fontSize: "11px", height: 20 });
		await page.locator(".gx-br-result", { hasText: "Field note" }).click();
		await page.locator(".gx-br-doccard").waitFor();
		const plain = await page.locator(".gx-br-card:not(.gx-br-doccard) .gx-br-objlink").evaluate((el) => ({ fontSize: getComputedStyle(el).fontSize, iconWidth: Math.round(el.querySelector("svg")?.getBoundingClientRect().width ?? 0) }));
		expect(plain).toEqual({ fontSize: "14px", iconWidth: 16 });
	} finally {
		await browser.close();
		server.stop(true);
	}
});
