import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("bulk Actions and type menus take focus on open, and tab closes them and continues past the trigger", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!script) throw new Error("Missing Browser script");
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "Alpha", body: "Body", source: "Person/p1", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "Person", displayName: "Person" }] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const trigger = page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true });
		await trigger.waitFor();
		await trigger.click();
		await page.getByRole("menuitem", { name: "Open all objects in new tab" }).waitFor();
		await page.waitForTimeout(400);
		expect(await page.evaluate(() => !!document.activeElement?.closest(".gx-br-bulk-menu"))).toBe(false);
		await trigger.click();
		await page.waitForFunction(() => !document.querySelector(".gx-br-bulk-menu"));
		await trigger.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Open all objects in new tab" }).waitFor();
		await page.waitForFunction(() => document.activeElement?.closest(".gx-br-bulk-menu"));
		const next = await trigger.evaluate((element) => {
			const focusable = [...document.querySelectorAll<HTMLElement>("#root a[href], #root button:not([disabled]), #root input, #root select, #root [tabindex]:not([tabindex='-1'])")];
			return focusable[focusable.indexOf(element as HTMLElement) + 1]?.outerHTML.slice(0, 80);
		});
		await page.keyboard.press("Tab");
		await page.waitForFunction(() => !document.querySelector(".gx-br-bulk-menu"));
		expect(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))).toBe(next);
		await page.keyboard.down("Shift");
		await page.keyboard.press("Tab");
		await page.keyboard.up("Shift");
		expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.closest(".gx-br-bulk-menu"));
		await page.keyboard.down("Shift");
		await page.keyboard.press("Tab");
		await page.keyboard.up("Shift");
		await page.waitForFunction(() => !document.querySelector(".gx-br-bulk-menu"));
		expect(await trigger.evaluate((element) => document.activeElement !== element && !!document.activeElement && document.activeElement !== document.body)).toBe(true);
		const types = page.getByRole("button", { name: "Pick types" });
		const typeNext = await types.evaluate((element) => {
			const focusable = [...document.querySelectorAll<HTMLElement>("#root a[href], #root button:not([disabled]), #root input, #root select, #root [tabindex]:not([tabindex='-1'])")];
			return focusable[focusable.indexOf(element as HTMLElement) + 1]?.outerHTML.slice(0, 80);
		});
		await types.focus();
		await page.keyboard.press("Enter");
		const person = page.getByRole("menuitemcheckbox", { name: "Person" });
		await person.waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemcheckbox");
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector('[role="menuitemcheckbox"]')?.getAttribute("aria-checked") === "true");
		await page.keyboard.press("Tab");
		await page.waitForFunction(() => !document.querySelector(".gx-br-type-menu"));
		expect(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))).toBe(typeNext);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
