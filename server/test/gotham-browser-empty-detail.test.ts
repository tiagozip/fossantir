import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps empty and error NonIdealState descriptions, icons and filled action glyphs readable", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	let mode: "empty" | "profile-error" = "empty";
	const personType = { apiName: "person", displayName: "Person", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } };
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") {
				return mode === "empty" ? Response.json({ data: [] }) : Response.json({ data: [{ id: "doc", title: "Ada Stone", source: "person/p1", body: "Ada Stone", annotations: [] }] });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [personType] });
			if (path === "/api/v2/ontologies/fossantir/objects/person/p1") return new Response("unavailable", { status: 503 });
			if (path === "/api/v2/ontologies/fossantir/objectTypes/person/outgoingLinkTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark" style="margin:0;height:100vh"><div id="root" style="height:100%"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-view > .bp6-non-ideal-state").waitFor();
		const measureContrast = (selector: string) =>
			page.locator(selector).evaluate((element) => {
				const parseColor = (raw: string): [number, number, number, number] => {
					if (raw.startsWith("color(srgb")) {
						const parts = raw.match(/([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?/);
						if (parts) return [Number(parts[1]) * 255, Number(parts[2]) * 255, Number(parts[3]) * 255, parts[4] ? Number(parts[4]) : 1];
					}
					const parts = raw.match(/[\d.]+/g);
					if (!parts || parts.length < 3) throw new Error(`Expected RGB color, got ${raw}`);
					return [Number(parts[0]), Number(parts[1]), Number(parts[2]), parts[3] !== undefined ? Number(parts[3]) : 1];
				};
				const blend = (fg: [number, number, number, number], bg: [number, number, number]): [number, number, number] => [
					fg[0] * fg[3] + bg[0] * (1 - fg[3]),
					fg[1] * fg[3] + bg[1] * (1 - fg[3]),
					fg[2] * fg[3] + bg[2] * (1 - fg[3]),
				];
				const luminance = ([r, g, b]: [number, number, number]) =>
					[r, g, b].map((channel) => { const value = channel / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; })
						.reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
				const layers: [number, number, number, number][] = [];
				for (let current: Element | null = element; current; current = current.parentElement) {
					const parsed = parseColor(getComputedStyle(current).backgroundColor);
					if (parsed[3] > 0) layers.push(parsed);
				}
				let backdrop: [number, number, number] = [255, 255, 255];
				for (const layer of layers.reverse()) backdrop = blend(layer, backdrop);
				const style = getComputedStyle(element);
				const rawFg = element instanceof SVGElement ? style.fill : style.color;
				const foreground = blend(parseColor(rawFg), backdrop);
				const high = Math.max(luminance(foreground), luminance(backdrop));
				const low = Math.min(luminance(foreground), luminance(backdrop));
				return (high + 0.05) / (low + 0.05);
			});
		expect(await measureContrast(".gx-br-view .bp6-non-ideal-state .bp6-non-ideal-state-text > div")).toBeGreaterThanOrEqual(4.5);
		expect(await measureContrast(".gx-br-view .bp6-non-ideal-state .bp6-non-ideal-state-visual .bp6-icon svg")).toBeGreaterThanOrEqual(3);
		expect(await measureContrast(".gx-br-view .bp6-non-ideal-state button .bp6-icon svg")).toBeGreaterThanOrEqual(4.5);
		const action = page.locator(".gx-br-view .bp6-non-ideal-state button");
		const initialSize = await action.evaluate((el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height]);
		await action.hover();
		expect(await measureContrast(".gx-br-view .bp6-non-ideal-state button .bp6-icon svg")).toBeGreaterThanOrEqual(4.5);
		await page.emulateMedia({ forcedColors: "active" });
		expect(await action.evaluate((el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height])).toEqual(initialSize);
		await page.emulateMedia({ forcedColors: "none" });
		mode = "profile-error";
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-profile-props .bp6-non-ideal-state").waitFor();
		expect(await measureContrast(".gx-br-profile-props .bp6-non-ideal-state .bp6-heading")).toBeGreaterThanOrEqual(4.5);
		expect(await measureContrast(".gx-br-profile-props .bp6-non-ideal-state .bp6-non-ideal-state-visual .bp6-icon svg")).toBeGreaterThanOrEqual(3);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
