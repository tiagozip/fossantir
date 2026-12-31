import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps the failed profile link Retry readable and usable on the light card", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const personType = { apiName: "person", displayName: "Person", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } };
	const orgType = { apiName: "org", displayName: "Organization", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } };
	let attempts = 0;
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Ada Stone", source: "person/p1", body: "Ada Stone", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [personType, orgType] });
			if (path === "/api/v2/ontologies/fossantir/objects/person/p1") return Response.json({ __apiName: "person", __primaryKey: "p1", name: "Ada Stone" });
			if (path === "/api/v2/ontologies/fossantir/objectTypes/person/outgoingLinkTypes") return Response.json({ data: [{ apiName: "organizations", displayName: "Organizations", objectTypeApiName: "org" }] });
			if (path.includes("/links/organizations")) {
				attempts++;
				if (attempts === 1) return new Response("unavailable", { status: 500 });
				return Response.json({ data: [{ __apiName: "org", __primaryKey: "o1", name: "North Desk" }] });
			}
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark" style="margin:0;height:100vh"><div id="root" style="height:100%"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const retry = page.locator(".gx-br-profile-links .gx-br-group").getByRole("button", { name: "Retry" });
		await retry.waitFor();
		const idle = await retry.evaluate((element) => {
			const card = element.closest(".gx-br-card");
			if (!card) throw new Error("Missing profile card");
			const style = getComputedStyle(element);
			return { foreground: style.color, card: getComputedStyle(card).backgroundColor, width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height };
		});
		expect(idle.foreground).toBe("rgb(28, 33, 39)");
		expect(idle.card).toBe("rgb(255, 255, 255)");
		await retry.hover();
		expect(await retry.evaluate((element) => getComputedStyle(element).color)).toBe(idle.foreground);
		await retry.focus();
		expect(await retry.evaluate((element) => getComputedStyle(element).color)).toBe(idle.foreground);
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await retry.evaluate((element) => {
			const card = element.closest(".gx-br-card");
			if (!card) throw new Error("Missing profile card");
			return { foreground: getComputedStyle(element).color, card: getComputedStyle(card).backgroundColor, width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height };
		});
		expect(forced.foreground).not.toBe(forced.card);
		expect([forced.width, forced.height]).toEqual([idle.width, idle.height]);
		await page.emulateMedia({ forcedColors: "none" });
		await retry.click();
		await page.locator(".gx-br-profile-links .gx-br-objlink", { hasText: "North Desk" }).waitFor();
		expect(attempts).toBe(2);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
