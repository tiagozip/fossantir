import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";

const report = { id: "report", title: "Short", objects: [], content: [{ type: "p", spans: [{ text: "Example" }] }] };
const dossiers = Array.from({ length: 8 }, (_, i) => ({ id: `d-${i}`, title: `Linked dossier ${i + 1}`, updatedAt: "2026-01-01T00:00:00Z", objects: [], content: [] }));
const maps = Array.from({ length: 8 }, (_, i) => ({ id: `m-${i}`, title: `Attachment map ${i + 1}`, updatedAt: "2026-01-01T00:00:00Z" }));

let server: ReturnType<typeof Bun.serve>;
let browser: Awaited<ReturnType<typeof chromium.launch>>;

beforeAll(async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const css = (await Promise.all([
		"node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css",
	].map((path) => Bun.file(path).text()))).join("\n");
	server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/v1/dossiers/report") return Response.json(report);
			if (path === "/gotham/api/v1/dossiers") return Response.json({ data: [report, ...dossiers] });
			if (path === "/gotham/api/v1/maps") return Response.json({ data: maps });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "inv_people", displayName: "Person", primaryKey: "id", properties: {} }] });
			if (path === "/api/v2/ontologies/fossantir/objects/inv_people") return Response.json({ data: Array.from({ length: 6 }, (_, i) => ({ __apiName: "inv_people", __primaryKey: `P${i + 1}`, name: `Person ${i + 1}` })) });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div class="gx-shell"><header class="gx-bar gx-bar-dossier"></header><main class="gx-main" id="root"></main></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop(true);
});

test.each([[1165, 701], [1165, 300], [320, 300]])("scrolls populated Insert and keeps object search unclipped at %d × %d", async (width, height) => {
	const page = await browser.newPage({ viewport: { width, height } });
	try {
		await page.goto(`${server.url}workspace/dossier?dossier=report`);
		await page.locator(".gx-ds-doc").waitFor();
		const trigger = page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Insert", exact: true });
		await trigger.scrollIntoViewIfNeeded();
		await trigger.click();
		const lastMap = page.getByRole("button", { name: "Attachment map 8", exact: true });
		await lastMap.waitFor();
		const search = page.getByRole("combobox", { name: "Search objects to mention" });
		await search.fill("Person");
		const option = page.getByRole("option", { name: /^Person 1\b/ });
		await option.waitFor();
		const menu = await page.locator(".gx-search-menu").boundingBox();
		const field = await search.boundingBox();
		if (!menu || !field) throw new Error("Missing object search portal");
		expect(menu.y).toBeGreaterThanOrEqual(0);
		expect(menu.y + menu.height).toBeLessThanOrEqual(height);
		expect(menu.y + menu.height <= field.y || menu.y >= field.y + field.height).toBe(true);
		await search.press("Escape");
		await option.waitFor({ state: "hidden" });
		const container = await page.locator(".gx-ds-insert").evaluate((el) => {
			const rect = el.getBoundingClientRect();
			return { top: rect.top, bottom: rect.bottom, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight };
		});
		expect(container.bottom).toBeLessThanOrEqual(height);
		expect(container.scrollHeight).toBeGreaterThan(container.clientHeight);
		await lastMap.scrollIntoViewIfNeeded();
		const mapBounds = await lastMap.boundingBox();
		if (!mapBounds) throw new Error("Missing last attachment button");
		expect(mapBounds.y).toBeGreaterThanOrEqual(container.top);
		expect(mapBounds.y + mapBounds.height).toBeLessThanOrEqual(height);
		await page.keyboard.press("Escape");
	} finally {
		await page.close();
	}
}, 240_000);
