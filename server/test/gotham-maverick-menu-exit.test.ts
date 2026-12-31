import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("closing review menus does not pull focus back after immediate Tab", async () => {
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
		const actions = page.getByRole("button", { name: "Actions", exact: true });
		const show = page.getByRole("button", { name: "All images", exact: true });
		for (const trigger of [actions, show, page.locator(".gx-mv-card-body .gx-mv-select")]) {
			await trigger.focus();
			await page.keyboard.press("Tab");
			const next = await page.evaluateHandle(() => document.activeElement);
			for (let attempt = 0; attempt < 3; attempt++) {
				await trigger.focus();
				await page.keyboard.press("Enter");
				await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
				await page.keyboard.press("Escape");
				await page.keyboard.press("Tab");
				await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
				expect(await next.evaluate((element) => element === document.activeElement)).toBe(true);
			}
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.press("Tab");
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			expect(await next.evaluate((element) => element === document.activeElement)).toBe(true);
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.keyboard.press("Tab");
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			expect(await next.evaluate((element) => element === document.activeElement)).toBe(true);
			await next.dispose();
			await trigger.focus();
			await page.keyboard.press("Shift+Tab");
			const previous = await page.evaluateHandle(() => document.activeElement);
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.press("Escape");
			await page.keyboard.press("Shift+Tab");
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			expect(await previous.evaluate((element) => element === document.activeElement)).toBe(true);
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.press("Shift+Tab");
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			expect(await previous.evaluate((element) => element === document.activeElement)).toBe(true);
			await previous.dispose();
		}
		await actions.click();
		await page.waitForFunction(() => document.activeElement?.textContent?.includes("Confirm all shown"));
		await show.click();
		await page.waitForFunction(() => document.activeElement?.textContent?.includes("All images"));
		await page.waitForFunction(() => document.querySelectorAll(".bp6-popover [role=menu]").length === 1);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("menuitem");
		await page.keyboard.press("Escape");
		await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
		expect(await show.evaluate((element) => element === document.activeElement)).toBe(true);
		for (const trigger of [actions, show, page.locator(".gx-mv-card-body .gx-mv-select")]) {
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.press("Escape");
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			expect(await page.evaluate(() => document.activeElement?.closest(".bp6-portal")?.hasAttribute("inert"))).toBe(false);
			await page.keyboard.press("Escape");
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
			await trigger.click();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.down("Space");
			await page.keyboard.press("Escape");
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			await page.keyboard.up("Space");
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			await page.keyboard.down("Space");
			await page.waitForFunction(() => ["menuitem", "menu"].includes(document.activeElement?.getAttribute("role") ?? ""));
			expect(await trigger.getAttribute("aria-expanded")).toBe("true");
			await page.keyboard.press("Escape");
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			await page.keyboard.down("Space");
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			await page.keyboard.up("Space");
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			await page.keyboard.press("Space");
			await page.waitForFunction(() => ["menuitem", "menu"].includes(document.activeElement?.getAttribute("role") ?? ""));
			expect(await trigger.getAttribute("aria-expanded")).toBe("true");
			await page.keyboard.press("Escape");
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			await page.keyboard.down("Space");
			await page.waitForFunction(() => ["menuitem", "menu"].includes(document.activeElement?.getAttribute("role") ?? ""));
			await page.locator(".gx-mv-panel-title").click();
			await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
			await page.keyboard.up("Space");
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
