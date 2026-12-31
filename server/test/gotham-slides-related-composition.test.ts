import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("focused related results ignore composing activation before ordinary selection", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-related.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs[0].text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/compass/api/search") return Response.json([{ result: { rid: "map-a", type: "gaia-map", name: "Harbor operations" } }]);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}`);
		await page.getByRole("button", { name: "Add related map", exact: true }).click();
		const option = page.getByRole("option", { name: /Harbor operations/ });
		await option.waitFor();
		const search = page.getByRole("combobox");
		await search.focus();
		await search.evaluate((node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true })));
		expect(await search.isVisible()).toBe(true);
		await search.evaluate((node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", keyCode: 229, bubbles: true, cancelable: true })));
		expect(await search.getAttribute("aria-activedescendant")).toBeNull();
		await search.press("ArrowDown");
		await search.evaluate((node) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }));
			node.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true, cancelable: true }));
		});
		expect(await page.locator("#root > output").innerText()).toBe("{}");
		await page.keyboard.press("Tab");
		expect(await option.evaluate((node) => node === document.activeElement)).toBe(true);
		for (const key of ["Enter", " "]) {
			await option.evaluate((node, value) => {
				node.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, isComposing: true }));
				node.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true, isComposing: true }));
			}, key);
			expect(await page.locator("#root > output").innerText()).toBe("{}");
			expect(await page.getByRole("combobox").isVisible()).toBe(true);
		}
		await option.evaluate((node) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }));
			node.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }));
		});
		expect(await page.locator("#root > output").innerText()).toBe("{}");
		expect(await option.isVisible()).toBe(true);
		await option.press("Enter");
		await page.getByRole("link", { name: "Harbor operations", exact: true }).waitFor();
		expect(JSON.parse(await page.locator("#root > output").innerText()).related.maps[0].rid).toBe("map-a");
		const remove = page.getByRole("button", { name: "Remove Harbor operations", exact: true });
		await remove.focus();
		await remove.evaluate((node) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
			node.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true, cancelable: true }));
		});
		expect(await page.getByRole("link", { name: "Harbor operations", exact: true }).count()).toBe(1);
		await remove.evaluate((node) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }));
			node.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true, cancelable: true }));
		});
		expect(await page.getByRole("link", { name: "Harbor operations", exact: true }).count()).toBe(1);
		await remove.press("Enter");
		expect(await page.getByRole("link", { name: "Harbor operations", exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
