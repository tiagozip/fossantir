import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("related picker marks attached resources as added and skips them", async () => {
	const result = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-related.tsx`], target: "browser" });
	expect(result.success).toBe(true);
	const js = await result.outputs[0].text();
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/compass/api/search") return Response.json([{ result: { rid: "map-a", type: "gaia-map", name: "Harbor operations" } }, { result: { rid: "map-b", type: "gaia-map", name: "Harbor docks" } }, { result: { rid: "map-c", type: "gaia-map", name: "Harbor roads" } }]);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		const state = page.locator("#root > output");
		const add = page.getByRole("button", { name: "Add related map" });
		await page.goto(`http://127.0.0.1:${server.port}`);
		await add.click();
		await page.getByRole("option", { name: /Harbor docks/ }).click();
		await page.waitForFunction(() => document.activeElement?.textContent === "Add related map", undefined, { timeout: 3000 });
		await add.press("Enter");
		const search = page.getByRole("combobox", { name: "Search related maps" });
		const docks = page.getByRole("option", { name: /Harbor docks/ });
		await docks.waitFor();
		expect(await docks.getAttribute("aria-disabled")).toBe("true");
		expect(await docks.innerText()).toContain("Added");
		expect(await page.getByRole("option", { name: /Harbor roads/ }).innerText()).toContain("gaia-map");
		await search.press("ArrowDown");
		await search.press("ArrowDown");
		expect(await page.getByRole("option", { name: /Harbor roads/ }).getAttribute("aria-selected")).toBe("true");
		expect(await docks.getAttribute("aria-selected")).toBe("false");
		await search.press("ArrowUp");
		expect(await page.getByRole("option", { name: /Harbor operations/ }).getAttribute("aria-selected")).toBe("true");
		await docks.click({ force: true });
		expect(await search.isVisible()).toBe(true);
		await search.press("Enter");
		await page.waitForFunction(() => document.activeElement?.textContent === "Add related map", undefined, { timeout: 3000 });
		const saved = JSON.parse(await state.innerText());
		expect(saved.related.maps.map((item: { rid: string }) => item.rid)).toEqual(["map-b", "map-a"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
