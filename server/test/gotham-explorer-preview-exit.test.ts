import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

for (const key of ["Tab", "Shift+Tab", "history", "pointer", "composition"]) test(`object type preview keeps ${key} focus outside its closing portal`, async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const type = { apiName: "people", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } };
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [type] });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example" }], totalCount: "1" });
		if (path.startsWith("/gotham/api/")) return Response.json({ favorites: [], data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
		const trigger = page.getByRole("button", { name: "Preview object type", exact: true }).first();
		const preview = page.getByRole("dialog", { name: "People preview" });
		if (key === "composition") {
			await trigger.click();
			await preview.waitFor();
			const start = preview.getByRole("button", { name: "Start exploration" });
			await start.focus();
			for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
				await start.evaluate(async (node, composition) => {
					node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...composition }));
					await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
				}, init);
				expect(await page.locator('.bp6-overlay-open [role="dialog"]').count()).toBe(1);
				expect(await start.evaluate((node) => node === document.activeElement)).toBe(true);
			}
			await page.keyboard.press("Escape");
			await preview.waitFor({ state: "hidden" });
			expect(await trigger.evaluate((node) => node === document.activeElement)).toBe(true);
			return;
		}
		if (key === "pointer") {
			await trigger.click();
			await preview.waitFor();
			const search = page.getByRole("textbox", { name: "Search objects", exact: true });
			await search.click();
			await preview.waitFor({ state: "hidden" });
			expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
			await trigger.click();
			await preview.getByRole("button", { name: "Start exploration" }).focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press("Enter");
			expect(new URL(page.url()).search).toBe("");
			await preview.getByRole("button", { name: "Start exploration" }).focus();
			await page.keyboard.press("Escape");
			await preview.waitFor({ state: "hidden" });
			return;
		}
		if (key === "history") {
			await trigger.click();
			await preview.waitFor();
			await page.evaluate(() => {
				history.pushState({}, "", "/workspace/objectExplorer?q=Example");
				dispatchEvent(new PopStateEvent("popstate"));
			});
			await preview.waitFor({ state: "hidden", timeout: 2000 });
			expect(await page.getByRole("textbox", { name: "Search objects", exact: true }).inputValue()).toBe("Example");
			return;
		}
		for (let round = 0; round < 10; round++) {
			await trigger.focus();
			await trigger.press("Enter");
			await preview.getByRole("button", { name: "Start exploration" }).focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press(key);
			expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal"))).toBe(false);
			await preview.waitFor({ state: "hidden" });
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
