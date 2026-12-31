import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("the Explorations menu narrows to items created by me or starred, and resets on reopen", async () => {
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
		const trigger = page.getByRole("button", { name: "Explorations", exact: true });
		await trigger.click();
		await page.getByRole("menuitem", { name: /Norway customers/ }).waitFor();
		const names = async () => (await page.getByRole("menuitem").allInnerTexts()).map((text) => text.split("\n")[0]).filter((text) => /customers|deliveries|review/.test(text));
		expect(await names()).toEqual(["Norway customers", "Winter deliveries", "Spring review"]);
		await page.getByRole("button", { name: "Created by me" }).click();
		expect(await names()).toEqual(["Norway customers", "Spring review"]);
		await page.getByRole("button", { name: "Favorites" }).click();
		expect(await names()).toEqual(["Winter deliveries"]);
		await page.getByRole("textbox", { name: "Search explorations", exact: true }).fill("norway");
		await page.getByRole("menuitem", { name: "No matching explorations" }).waitFor();
		await page.getByRole("button", { name: "All", exact: true }).click();
		expect(await names()).toEqual(["Norway customers"]);
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: /Norway customers/ }).waitFor({ state: "detached" });
		await trigger.click();
		await page.getByRole("menuitem", { name: /Norway customers/ }).waitFor();
		expect(await page.getByRole("button", { name: "All", exact: true }).getAttribute("aria-pressed")).toBe("true");
		expect(await names()).toEqual(["Norway customers", "Winter deliveries", "Spring review"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 600_000);
