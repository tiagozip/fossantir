import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("a key released on a toolbar button that never saw its press does not activate it", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = (await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) + (await Bun.file(`${root}/web/gotham/gotham.css`).text());
	const items = [
		{ id: "norway", title: "Norway customers", objectType: "people", path: [], createdBy: "u-me" },
		{ id: "winter", title: "Winter deliveries", objectType: "people", path: [], createdBy: "u-other" },
		{ id: "spring", title: "Spring review", objectType: "people", path: [], createdBy: "u-me" },
	];
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "people", displayName: "Person", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } }] });
			if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
			if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example" }], totalCount: "1" });
			if (path === "/gotham/api/users/me") return Response.json({ id: "u-me", username: "me", displayName: "Me" });
			if (path === "/gotham/api/users/me/prefs") return Response.json({ stars: [{ href: "/workspace/objectExplorer?exploration=winter", title: "Winter deliveries" }], favorites: [], muted: [], seen: {} });
			if (path === "/gotham/api/v1/explorations") return Response.json({ data: items });
			if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		page.setDefaultTimeout(90_000);
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`, { waitUntil: "domcontentloaded" });
		await page.locator(".gx-table tbody tr").first().waitFor();
		const menu = page.getByRole("textbox", { name: "Search explorations" });
		const saveInput = page.getByRole("textbox", { name: "Exploration name" });
		const explorations = page.getByRole("button", { name: "Explorations", exact: true });
		await explorations.focus();
		await page.keyboard.down("Space");
		await menu.waitFor();
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "detached" });
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Save as");
		await page.keyboard.down("Space");
		await page.keyboard.down("Space");
		await page.keyboard.up("Space");
		await page.waitForTimeout(1000);
		expect(await saveInput.count()).toBe(0);
		expect(await page.getByRole("button", { name: "Save as", exact: true }).evaluate((node) => node.classList.contains("bp6-active"))).toBe(false);
		expect(await menu.count()).toBe(0);
		await page.keyboard.press("Enter");
		await saveInput.waitFor();
		await page.keyboard.press("Escape");
		await saveInput.waitFor({ state: "detached" });
		await explorations.focus();
		await page.keyboard.press("Space");
		await menu.waitFor();
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 600_000);
