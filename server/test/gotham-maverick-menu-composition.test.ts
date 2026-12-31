import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("review menus ignore navigation and dismissal keys during composition", async () => {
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
		const triggers = [
			page.getByRole("button", { name: "Actions", exact: true }),
			page.getByRole("button", { name: "All images", exact: true }),
			page.locator(".gx-mv-card-body .gx-mv-select"),
		];
		for (const trigger of triggers) {
			await trigger.focus();
			for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
				for (const key of ["Enter", " "]) {
					await trigger.evaluate((element, init) => element.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true })), { ...composition, key });
					expect(await trigger.getAttribute("aria-expanded")).toBe("false");
				}
			}
			await trigger.click();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			const active = await page.locator(":focus").elementHandle();
			const label = await active.textContent();
			for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
				const results = await active.evaluate((element, init) => ["ArrowDown", "ArrowUp", "Home", "End", "Escape", "Tab", "Enter", " "].map((key) => ({
					key,
					unconsumed: element.dispatchEvent(new KeyboardEvent("keydown", { ...init, key, bubbles: true, cancelable: true })),
					focused: document.activeElement === element,
				})), composition);
				for (const result of results) expect(result).toEqual({ key: result.key, unconsumed: true, focused: true });
				expect(await trigger.getAttribute("aria-expanded")).toBe("true");
			}
			await page.keyboard.press("ArrowDown");
			await active.dispose();
			expect(await page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("menuitem");
			expect(await page.evaluate(() => document.activeElement?.textContent)).not.toBe(label);
			await page.keyboard.press("Escape");
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
