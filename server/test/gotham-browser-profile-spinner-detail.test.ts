import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const luminance = (rgb: string) => {
	const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map((value) => {
		const channel = Number(value) / 255;
		return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const blend = (raw: string, backdrop: [number, number, number]): string => {
	const parts = (raw.match(/[\d.]+/g) ?? []).map(Number);
	const alpha = parts[3] ?? 1;
	const channels = [0, 1, 2].map((i) => Math.round(parts[i] * alpha + backdrop[i] * (1 - alpha)));
	return `rgb(${channels.join(", ")})`;
};

const contrast = (a: string, b: string) => {
	const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (high + 0.05) / (low + 0.05);
};

test("keeps profile loading spinner head distinct from its track and readable on white cards", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	let releaseLinks = () => {};
	const linksGate = new Promise<void>((resolve) => {
		releaseLinks = resolve;
	});
	const personType = { apiName: "person", displayName: "Person", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } };
	const orgType = { apiName: "org", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } };
	const server = Bun.serve({
		port: 0,
		idleTimeout: 120,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Ada Stone", source: "person/p1", body: "Ada Stone", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [personType, orgType] });
			if (path === "/api/v2/ontologies/fossantir/objects/person/p1") return Response.json({ __apiName: "person", __primaryKey: "p1", name: "Ada Stone" });
			if (path === "/api/v2/ontologies/fossantir/objectTypes/person/outgoingLinkTypes") return Response.json({ data: [{ apiName: "organizations", displayName: "Organization", objectTypeApiName: "org" }] });
			if (path.includes("/links/organizations")) {
				await linksGate;
				return Response.json({ data: [{ __apiName: "org", __primaryKey: "o1", name: "North Desk" }] });
			}
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark" style="margin:0;height:100vh"><div id="root" style="height:100%"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const spinner = page.locator(".gx-br-profile-links .bp6-spinner");
		await spinner.waitFor();
		const read = () =>
			spinner.evaluate((element) => {
				const head = element.querySelector(".bp6-spinner-head");
				const track = element.querySelector(".bp6-spinner-track");
				const card = element.closest(".gx-br-card");
				if (!head || !track || !card) throw new Error("Missing spinner elements");
				return {
					head: getComputedStyle(head).stroke,
					track: getComputedStyle(track).stroke,
					card: getComputedStyle(card).backgroundColor,
				};
			});
		const normal = await read();
		expect(normal.card).toBe("rgb(255, 255, 255)");
		const headContrast = contrast(blend(normal.head, [255, 255, 255]), normal.card);
		const trackContrast = contrast(blend(normal.track, [255, 255, 255]), normal.card);
		expect(headContrast).toBeGreaterThanOrEqual(4.5);
		expect(trackContrast).toBeLessThan(2);
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await read();
		expect(contrast(forced.head, forced.card)).toBeGreaterThanOrEqual(3);
		await page.emulateMedia({ forcedColors: "none" });
		expect((await read()).head).toBe(normal.head);
	} finally {
		releaseLinks();
		await browser.close();
		server.stop(true);
	}
});
