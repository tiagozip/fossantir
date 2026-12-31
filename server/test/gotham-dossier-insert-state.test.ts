import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([[1165, 701], [320, 701], [200, 160]])("insert popover closes one layer at a time and restores focus at %d × %d px", async (width, height) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const id = "report";
	const endpoint = `/gotham/api/v1/dossiers/${id}`;
	let dossier = { id, title: "Insert check", objects: [] as string[], content: [{ type: "p", spans: [{ text: "Before " }] }] };
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === endpoint) {
				if (request.method === "PUT") dossier = { ...dossier, ...(await request.json() as Partial<typeof dossier>) };
				return Response.json(dossier);
			}
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh;padding-top:27px"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const origin = `http://localhost:${server.port}`;
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width, height } });
		await page.route("**/api/v2/ontologies/fossantir/objectTypes?*", (route) => route.fulfill({ json: { data: [{ apiName: "inv_people", displayName: "Person", primaryKey: "id", properties: {} }] } }));
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people?pageSize=*", (route) => route.fulfill({ json: { data: Array.from({ length: 12 }, (_, index) => ({ __apiName: "inv_people", __primaryKey: `P${index + 1}`, name: `Person ${index + 1}` })) } }));
		await page.goto(`${origin}/workspace/dossier?dossier=${encodeURIComponent(id)}`);
		const editor = page.getByLabel("Dossier text", { exact: true });
		const insert = page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Insert" });
		const search = page.getByRole("combobox", { name: "Search objects to mention" });
		await editor.click();
		await page.keyboard.press("End");
		await insert.click();
		expect(await insert.getAttribute("aria-pressed")).toBe("true");
		await search.fill("Person");
		const option = page.getByRole("option", { name: /^Person 1\b/ });
		await option.waitFor();
		const menu = await page.locator(".gx-search-menu").boundingBox();
		if (!menu) throw new Error("Missing object search menu");
		expect(menu.x).toBeGreaterThanOrEqual(0);
		expect(menu.y).toBeGreaterThanOrEqual(0);
		expect(menu.x + menu.width).toBeLessThanOrEqual(width);
		expect(menu.y + menu.height).toBeLessThanOrEqual(height);
		const field = await search.boundingBox();
		if (!field) throw new Error("Missing object search field");
		expect(menu.y + menu.height <= field.y || menu.y >= field.y + field.height).toBe(true);
		for (let index = 0; index < 11; index++) await search.press("ArrowDown");
		const activeId = await search.getAttribute("aria-activedescendant");
		const activeOption = page.locator(`[id=${JSON.stringify(activeId)}]`);
		const activeBounds = await activeOption.boundingBox();
		if (!activeBounds) throw new Error("Missing active object search option");
		expect(activeBounds.y).toBeGreaterThanOrEqual(menu.y);
		expect(activeBounds.y + activeBounds.height).toBeLessThanOrEqual(menu.y + menu.height);
		await option.click();
		await search.waitFor({ state: "hidden" });
		expect(await editor.evaluate((el) => document.activeElement === el)).toBe(true);
		const saved = page.waitForResponse((response) => response.url() === `${origin}${endpoint}` && response.request().method() === "PUT" && (response.request().postData() ?? "").includes("after"));
		await page.keyboard.type("after");
		expect(await editor.textContent()).toContain("after");
		expect((await saved).ok()).toBe(true);
		const stored = await page.evaluate(async (path) => fetch(path, { cache: "no-store" }).then((response) => response.json()), endpoint);
		expect(JSON.stringify(stored.content)).toContain("after");
		expect(stored.objects).toEqual(["inv_people/P1"]);

		await insert.click();
		await page.waitForFunction(() => document.activeElement?.getAttribute("placeholder") === "Search objects to mention");
		await search.fill("Person");
		await option.waitFor();
		await page.keyboard.press("Escape");
		await option.waitFor({ state: "hidden" });
		expect(await search.isVisible()).toBe(true);
		expect(await search.evaluate((el) => document.activeElement === el)).toBe(true);
		expect(await insert.getAttribute("aria-pressed")).toBe("true");
		await page.keyboard.press("Escape");
		await search.waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Insert");
		expect(await insert.evaluate((el) => document.activeElement === el)).toBe(true);
		await insert.click();
		await search.fill("Person");
		await option.waitFor();
		const mentions = await editor.locator("[data-object]").count();
		await page.setViewportSize({ width, height: 45 });
		await page.waitForFunction(() => document.querySelector('[aria-label="Search objects to mention"]')?.getAttribute("aria-expanded") === "false");
		expect(await search.getAttribute("aria-expanded")).toBe("false");
		await search.press("ArrowDown");
		await search.press("Enter");
		expect(await editor.locator("[data-object]").count()).toBe(mentions);
	} finally {
		await browser?.close();
		await server.stop(true);
	}
});
