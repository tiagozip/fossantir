import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("review history dismisses open menus without delayed focus theft", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-state.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing fixture bundle");
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path.includes("/objects/airports")) return Response.json({ data: [{ __apiName: "airports", __primaryKey: "one", __title: "First airport", lat: 40, lon: -74 }] });
			if (path.includes("/objects/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><body class="bp6-dark"><input aria-label="Outside"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/maverick`);
		await page.locator(".gx-mv-card-head").first().waitFor();
		const triggers = [page.getByRole("button", { name: "Actions", exact: true }), page.getByRole("button", { name: "All images", exact: true }), page.locator(".gx-mv-card-body .gx-mv-select")];
		for (const trigger of triggers) {
			if (trigger === triggers[2]) await page.locator(".gx-mv-card-head").nth(1).click();
			await page.evaluate(() => history.pushState(null, "", "?state=next"));
			await trigger.click();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.goBack();
			await page.waitForFunction(() => location.search === "");
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			if (trigger === triggers[2]) expect(await page.locator(".gx-mv-card.gx-on .gx-mv-card-head").evaluate((element) => element === document.activeElement)).toBe(true);
			else expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
			await trigger.click();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.getByRole("textbox", { name: "Outside" }).focus();
			await page.goForward();
			await page.waitForFunction(() => location.search === "?state=next");
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			expect(await page.getByRole("textbox", { name: "Outside" }).evaluate((element) => element === document.activeElement)).toBe(true);
			await page.goBack();
			await page.waitForFunction(() => location.search === "");
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
