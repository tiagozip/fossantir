import { writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const [output] = process.argv.slice(2);
if (!output) throw new Error("Usage: bun scripts/gotham/browser-detail-capture.ts output.png");
const { chromium } = await import("playwright");

const built = await Bun.build({
	entrypoints: [join(root, "server/test/fixtures/browser-link-tooltip.tsx")],
	target: "browser",
	format: "iife",
});
if (!built.success) throw new Error(built.logs.map(String).join("\n"));
const script = built.outputs.find((o) => o.path.endsWith(".js"));
const style = built.outputs.find((o) => o.path.endsWith(".css"));
if (!script || !style) throw new Error("Missing Browser assets");
const blueprint = Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"));
const gotham = Bun.file(join(root, "web/gotham/gotham.css"));
const fonts = [
	[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2"],
	[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2"],
	[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885.woff2"],
] as const;
const fontCss = fonts.map(([w, h]) => `@font-face{font-family:source-sans-pro;font-weight:${w};src:url(/fonts/${h}) format("woff2")}`).join("");

const img = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'><rect width='64' height='64' fill='%238899aa'/></svg>";
const person = {
	__apiName: "person", __primaryKey: "p1", name: "Ada Stone",
	firstName: "Ada", lastName: "Stone", dob: "1990-04-02", gender: "Female",
	height: "172", nationality: "United Kingdom",
	photo: img,
};
const personType = {
	apiName: "person", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name",
	properties: {
		firstName: { displayName: "First name", dataType: { type: "string" } },
		lastName: { displayName: "Last name", dataType: { type: "string" } },
		dob: { displayName: "Date of birth", dataType: { type: "date" } },
		gender: { displayName: "Gender", dataType: { type: "string" } },
		height: { displayName: "Height", dataType: { type: "string" } },
		nationality: { displayName: "Nationality", dataType: { type: "string" } },
		photo: { displayName: "Portrait", dataType: { type: "string" } },
	},
};
const orgType = { apiName: "org", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } };

const server = Bun.serve({
	port: 0,
	fetch(req) {
		const path = new URL(req.url).pathname;
		if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
		if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
		if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
		if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
		if (path.startsWith("/fonts/")) return new Response(Bun.file(join(root, "bundles/frontend", path.slice(7))), { headers: { "content-type": "font/woff2" } });
		if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "d1", title: "Ada Stone", source: "person/p1", body: "Ada Stone", annotations: [] }] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [personType, orgType] });
		if (path === "/api/v2/ontologies/fossantir/objects/person/p1") return Response.json(person);
		if (path === "/api/v2/ontologies/fossantir/objectTypes/person/outgoingLinkTypes") return Response.json({
			data: [
				{ apiName: "organizations", displayName: "Organization", objectTypeApiName: "org" },
				{ apiName: "associates", displayName: "Person", objectTypeApiName: "person" },
				{ apiName: "cases", displayName: "Case", objectTypeApiName: "org" },
				{ apiName: "notes", displayName: "Note", objectTypeApiName: "org" },
			],
		});
		if (path.includes("/links/organizations")) return Response.json({
			data: Array.from({ length: 7 }, (_, i) => ({ __apiName: "org", __primaryKey: `o${i}`, name: `Harbor Unit ${i + 1}` })),
		});
		if (path.includes("/links/associates")) return Response.json({
			data: Array.from({ length: 7 }, (_, i) => ({ __apiName: "person", __primaryKey: `p${i + 2}`, name: `Analyst ${i + 1}` })),
		});
		if (path.includes("/links/cases")) return Response.json({
			data: Array.from({ length: 6 }, (_, i) => ({ __apiName: "org", __primaryKey: `c${i}`, name: `Port Inspection Audit Case Number ${i + 10}` })),
		});
		if (path.includes("/links/notes")) return Response.json({
			data: Array.from({ length: 4 }, (_, i) => ({ __apiName: "org", __primaryKey: `n${i}`, name: `Shift Log ${i + 1}` })),
		});
		if (path === "/gotham/api/v1/subscriptions") return Response.json({ data: [] });
		return new Response(`<!doctype html><html class="bp6-dark"><head><style>${fontCss}</style><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark" style="margin:0;height:100vh"><div id="root" style="height:100%"></div><script src="/fixture.js"></script></body></html>`, { headers: { "content-type": "text/html" } });
	},
});

const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
	await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
	await page.locator(".gx-br-propgrid").waitFor();
	await page.locator(".gx-br-objlink").first().waitFor();
	await page.locator(".gx-br-media-item").waitFor();
	const loaded = await page.evaluate(async () => (await Promise.all([400, 600, 700].map((w) => document.fonts.load(`${w} 14px source-sans-pro`)))).every((f) => f.length > 0 && f.every((x) => x.status === "loaded")));
	if (!loaded) throw new Error("Source Sans faces did not load");
	await page.mouse.move(700, 1);
	writeFileSync(output, await page.screenshot({ animations: "disabled" }), { flag: "wx" });
	console.log("rects", JSON.stringify(await page.evaluate(() => ({
		props: document.querySelector(".gx-br-profile-props")?.getBoundingClientRect().toJSON(),
		links: document.querySelector(".gx-br-profile-links")?.getBoundingClientRect().toJSON(),
		media: document.querySelector(".gx-br-profile-media")?.getBoundingClientRect().toJSON(),
	}))));
} finally {
	await browser.close();
	server.stop(true);
}
