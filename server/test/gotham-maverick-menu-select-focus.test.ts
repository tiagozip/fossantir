import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("keyboard menu selection restores the tab order without reopening the menu", async () => {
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
			return new Response('<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/maverick`);
		await page.locator(".gx-mv-card-head").first().waitFor();
		for (const trigger of [page.getByRole("button", { name: "All images", exact: true }), page.locator(".gx-mv-card-body .gx-mv-select")]) {
			for (const [key, tab] of [["Enter", "Tab"], ["Space", "Shift+Tab"]]) {
				await trigger.focus();
				await page.keyboard.press(tab);
				const neighbor = await page.evaluateHandle(() => document.activeElement);
				await trigger.focus();
				await page.keyboard.press("Enter");
				await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
				await page.clock.pauseAt(new Date(Date.now() + 100));
				await page.keyboard.press(key);
				expect(await trigger.getAttribute("aria-expanded")).toBe("false");
				await page.keyboard.press(tab);
				expect(await neighbor.evaluate((element) => element === document.activeElement)).toBe(true);
				await page.clock.resume();
				await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
				await neighbor.dispose();
			}
		}
		const actions = page.getByRole("button", { name: "Actions", exact: true });
		await actions.focus();
		await page.keyboard.press("Tab");
		const afterActions = await page.evaluateHandle(() => document.activeElement);
		await actions.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
		await page.clock.pauseAt(new Date(Date.now() + 100));
		await page.keyboard.press("Enter");
		expect(await actions.getAttribute("aria-expanded")).toBe("false");
		await page.keyboard.press("Tab");
		expect(await afterActions.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.clock.resume();
		await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
		await afterActions.dispose();
		await actions.click();
		for (const name of ["Confirm all shown", "Dismiss all shown"]) expect(await page.getByRole("menuitem", { name, exact: true }).isDisabled()).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
