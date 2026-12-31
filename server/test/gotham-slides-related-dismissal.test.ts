import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("related pickers preserve immediate Escape to Tab focus handoff", async () => {
	const root = `${import.meta.dir}/../..`;
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-related.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text() + await Bun.file(`${root}/web/gotham/slides.css`).text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/compass/api/search") return Response.json([{ result: { rid: "map-harbor", type: "gaia-map", name: "Harbor operations" } }]);
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><button id="outside">Outside</button><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}`);
		for (let attempt = 0; attempt < 20; attempt++) {
			const add = page.getByRole("button", { name: "Add related map", exact: true });
			await add.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "combobox");
			if (attempt === 0) {
				await page.evaluate(() => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true })));
				await page.waitForTimeout(50);
				expect(await page.getByRole("combobox", { name: "Search related maps" }).isVisible()).toBe(true);
			}
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			await page.waitForTimeout(350);
			expect(await page.getByRole("button", { name: "Add related sheet", exact: true }).evaluate((button) => button === document.activeElement)).toBe(true);
		}
		await page.getByRole("button", { name: "Add related map", exact: true }).click();
		const search = page.getByRole("combobox", { name: "Search related maps" });
		await page.getByRole("option", { name: "Harbor operations" }).waitFor();
		await search.press("ArrowDown");
		await search.press("Enter");
		await page.keyboard.press("Tab");
		await page.waitForTimeout(350);
		expect(await page.getByRole("button", { name: "Add related sheet", exact: true }).evaluate((button) => button === document.activeElement)).toBe(true);
		expect(await page.getByRole("link", { name: "Harbor operations", exact: true }).count()).toBe(1);
		await page.getByRole("button", { name: "Add related map", exact: true }).click();
		await page.getByRole("option", { name: "Harbor operations" }).waitFor();
		await search.press("ArrowDown");
		await page.keyboard.down("Enter");
		await page.locator("#outside").focus();
		await page.keyboard.up("Enter");
		expect(await page.locator("#outside").evaluate((button) => button === document.activeElement)).toBe(true);
		expect(await search.count()).toBe(1);
		await page.getByRole("button", { name: "Outside", exact: true }).click();
		await search.waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Add related map", exact: true }).click();
		await page.getByRole("option", { name: "Harbor operations" }).waitFor();
		await search.press("ArrowDown");
		await page.keyboard.down("Enter");
		await page.keyboard.press("Escape");
		await page.keyboard.up("Enter");
		await page.waitForTimeout(350);
		expect(await search.count()).toBe(0);
		expect(await page.getByRole("button", { name: "Add related map", exact: true }).evaluate((button) => button === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "combobox");
		await page.keyboard.down("Space");
		await page.keyboard.press("Escape");
		await page.keyboard.up("Space");
		expect(await page.getByRole("button", { name: "Add related map", exact: true }).getAttribute("aria-expanded")).toBe("false");
		await search.waitFor({ state: "detached" });
		await page.locator("#outside").focus();
		await page.waitForTimeout(350);
		expect(await page.locator("#outside").evaluate((button) => button === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
