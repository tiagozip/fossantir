import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect as expectBrowser } from "../../scripts/playwright-expect";

const ROOT = join(import.meta.dir, "../..");

test("globe Board reports seed failure and retries instead of claiming no cards", async () => {
	const build = await Bun.build({
		entrypoints: [join(ROOT, "web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	expect(build.success).toBe(true);
	const js = await build.outputs[0].text();
	const css = `${readFileSync(join(ROOT, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(ROOT, "web/gotham/gotham.css"), "utf8")}`;
	let objectRequests = 0;
	const server = Bun.serve({
		port: 0,
		fetch: (req) => {
			const url = new URL(req.url);
			if (url.pathname === "/workspace/gaiaHomeApp") return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/gotham/assets/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/gotham/assets/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
			if (url.pathname === "/gotham/assets/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (url.pathname === "/gotham/assets/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (url.pathname === "/gotham/assets/maplibre-worker.js") return new Response("self.onmessage=()=>{}", { headers: { "content-type": "text/javascript" } });
			if (url.pathname === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, defaults: { gaiaBasemap: "dark", gaiaMode: "globe", workbenchStages: [] }, apps: { gaia: { enabled: true } } });
			if (url.pathname === "/gotham/api/users/me") return Response.json({ id: "u1", username: "analyst", displayName: "Analyst", initials: "AN", isAdmin: true });
			if (url.pathname === "/gotham/api/users/me/prefs") return Response.json({ stars: [], favorites: [], muted: [], seen: {} });
			if (url.pathname === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "inv_people", displayName: "People", primaryKey: "id", properties: {} }] });
			if (url.pathname === "/api/v2/ontologies/fossantir/objects/inv_people" && url.searchParams.get("pageSize") === "500") return Response.json({ data: [] });
			if (url.pathname === "/gotham/api/live/sources") return Response.json({ data: [] });
			if (url.pathname === "/gotham/api/v1/boards") return Response.json({ data: [] });
			if (url.pathname.startsWith("/gotham/api/v1/")) return Response.json({ data: [] });
			if (url.pathname.startsWith("/api/v2/ontologies/fossantir/objects/inv_")) {
				objectRequests++;
				return objectRequests === 1 ? Response.json({}, { status: 503 }) : Response.json({ data: [] });
			}
			return Response.json({ data: [] });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/gaiaHomeApp?mode=globe&side=board`);
		const board = page.getByRole("complementary", { name: "Board" });
		await expectBrowser(board.getByRole("alert")).toContainText("Could not load board.", { timeout: 10_000 });
		await expectBrowser(board.getByText("No cards in this board.")).not.toBeVisible();
		await board.getByRole("button", { name: "Retry" }).press("Enter");
		await expectBrowser(board.getByText("No cards in this board.")).toBeVisible();
		expect(objectRequests).toBe(2);
		expect(await board.getByRole("textbox", { name: "Search cards" }).evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
