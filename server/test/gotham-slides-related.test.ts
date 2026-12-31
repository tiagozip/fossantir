import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("slides searches, selects map references by keyboard and removes them", async () => {
	const result = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-related.tsx`], target: "browser" });
	expect(result.success).toBe(true);
	const js = await result.outputs[0].text();
	const requests: Record<string, unknown>[] = [];
	let failSearch = true;
	const retryGate = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/compass/api/search") {
			const request = await req.json() as Record<string, unknown>;
			requests.push(request);
			if (request.text !== "Harbor" && failSearch) return Response.json([]);
			if (failSearch) {
				failSearch = false;
				return new Response("search unavailable", { status: 503 });
			}
			await retryGate.promise;
			return Response.json([{ result: { rid: "map-harbor", type: "gaia-map", name: "Harbor operations" } }, { result: { rid: "map-docks", type: "gaia-map", name: "Harbor docks" } }]);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		const state = page.locator("#root > output");
		await page.goto(`http://127.0.0.1:${server.port}`);
		await page.getByRole("button", { name: "Add related map" }).click();
		await page.getByPlaceholder("Search related maps").fill("Harbor");
		await page.getByRole("alert").waitFor();
		const search = page.getByRole("combobox", { name: "Search related maps" });
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		await retry.focus();
		for (const key of ["Enter", " "]) {
			for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
				await retry.evaluate((node, init) => {
					node.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
					node.dispatchEvent(new KeyboardEvent("keyup", { key: init.key, bubbles: true, cancelable: true }));
				}, { key, ...composition });
				expect(await page.getByRole("alert").count()).toBe(1);
				expect(await retry.evaluate((node) => document.activeElement === node)).toBe(true);
			}
		}
		await retry.press("Enter");
		expect(await search.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.getByRole("status", { name: "Loading related maps" }).waitFor();
		retryGate.resolve();
		await page.getByRole("option", { name: "Harbor operations" }).waitFor();
		expect(await page.getByRole("status", { name: "Loading related maps" }).count()).toBe(0);
		expect(await search.evaluate((node) => document.activeElement === node)).toBe(true);
		await search.press("ArrowUp");
		expect(await page.getByRole("option", { name: "Harbor docks" }).getAttribute("aria-selected")).toBe("true");
		expect(await search.getAttribute("aria-activedescendant")).toBe(await page.getByRole("option", { name: "Harbor docks" }).getAttribute("id"));
		await search.press("ArrowDown");
		expect(await page.getByRole("option", { name: "Harbor operations" }).getAttribute("aria-selected")).toBe("true");
		await search.press("Enter");
		const addMap = page.getByRole("button", { name: "Add related map" });
		const addMapHasFocus = () => addMap.evaluate((button) => document.activeElement === button);
		await page.waitForFunction(() => document.activeElement?.textContent === "Add related map", undefined, { timeout: 2000 });
		expect(await addMapHasFocus()).toBe(true);
		expect(await state.innerText()).toContain('"rid":"map-harbor"');
		expect(await page.getByRole("link", { name: "Harbor operations" }).getAttribute("href")).toBe("/workspace/gaiaHomeApp?map=map-harbor");
		expect(requests.some((request) => JSON.stringify(request).includes('"type":"gaia-map"'))).toBe(true);
		const removeMap = page.getByRole("button", { name: "Remove Harbor operations", exact: true });
		await page.getByRole("link", { name: "Harbor operations" }).focus();
		await page.keyboard.press("Tab");
		expect(await removeMap.evaluate((button) => document.activeElement === button)).toBe(true);
		await page.keyboard.press("Enter");
		expect(await state.innerText()).toBe('{"related":{"maps":[]}}');
		expect(await addMapHasFocus()).toBe(true);
		await page.getByRole("button", { name: "Add related map" }).click();
		await page.getByRole("option", { name: "Harbor operations" }).waitFor();
		await search.press("ArrowDown");
		await search.press("ArrowDown");
		expect(await page.getByRole("option", { name: "Harbor docks" }).getAttribute("aria-selected")).toBe("true");
		await search.fill("Harbor");
		expect(await search.getAttribute("aria-activedescendant")).toBeNull();
		await page.getByRole("option", { name: "Harbor docks" }).waitFor();
		await search.press("Escape");
		await search.waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.textContent === "Add related map", undefined, { timeout: 2000 });
		expect(await addMapHasFocus()).toBe(true);
		expect(await state.innerText()).toBe('{"related":{"maps":[]}}');
		await addMap.press("Enter");
		await page.getByRole("option", { name: "Harbor operations" }).waitFor();
		await search.press("ArrowDown");
		await search.press("Enter");
		await page.waitForFunction(() => document.activeElement?.textContent === "Add related map");
		await page.getByRole("link", { name: "Harbor operations" }).focus();
		await page.keyboard.press("Tab");
		await page.keyboard.press("Space");
		expect(await state.innerText()).toBe('{"related":{"maps":[]}}');
		expect(await addMapHasFocus()).toBe(true);
		expect(await search.count()).toBe(0);
		await addMap.press("Enter");
		await page.getByRole("option", { name: "Harbor operations" }).waitFor();
		await search.press("ArrowDown");
		await search.press("Enter");
		await page.waitForFunction(() => document.activeElement?.textContent === "Add related map");
		await removeMap.focus();
		await page.keyboard.down("Enter");
		await addMap.focus();
		await page.keyboard.up("Enter");
		expect(await state.innerText()).toContain('"rid":"map-harbor"');
		await removeMap.click();
		expect(await state.innerText()).toBe('{"related":{"maps":[]}}');
	} finally {
		retryGate.resolve();
		await browser.close();
		server.stop(true);
	}
});
