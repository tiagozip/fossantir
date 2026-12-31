import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Copy properties preserves the clipboard when the object cannot be read", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const gotham = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
	const card = { id: "permit-1", title: "Permit review", type: "case", pk: "1", stage: "intake", priority: 1, checks: [], created: "2025-01-01", log: [], assignee: "" };
	const server = Bun.serve({
		port: 0,
		fetch: (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(blueprint + gotham, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/boards/permits")) return Response.json({ id: "permits", name: "Permits", cards: [card] });
			if (path.endsWith("/objects/case/1")) return new Response(null, { status: 503 });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ permissions: ["clipboard-read", "clipboard-write"] });
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=permits`);
		await page.evaluate(() => navigator.clipboard.writeText("Meeting notes"));
		await page.getByRole("button", { name: /Permit review/ }).click({ button: "right" });
		await Promise.all([
			page.getByText("Could not load properties to copy", { exact: true }).waitFor(),
			page.getByRole("menuitem", { name: "Copy properties", exact: true }).click(),
		]);
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Meeting notes");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
