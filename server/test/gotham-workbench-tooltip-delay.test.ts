import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a Workbench tooltip disabled during its hover delay neither opens later nor consumes Escape", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-tooltip-delay.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.clock.install({ time: 0 });
		await page.goto(`http://localhost:${server.port}`);
		const trigger = page.getByRole("button", { name: "Archive selected card", exact: true });
		const toggle = page.getByRole("button", { name: "Toggle disabled", exact: true });
		await trigger.waitFor();
		const tips = () => page.locator(".bp6-tooltip").count();
		const box = await trigger.boundingBox();
		if (!box) throw new Error("trigger has no box");
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.clock.runFor(100);
		await toggle.evaluate((node: HTMLButtonElement) => node.click());
		await page.getByLabel("Disabled state").filter({ hasText: "true" }).waitFor();
		await page.clock.runFor(1000);
		expect(await tips()).toBe(0);
		const escape = await page.evaluate(() => {
			const key = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true });
			document.body.dispatchEvent(key);
			return key.defaultPrevented;
		});
		expect(escape).toBe(false);
		await page.mouse.move(5, 5);
		await toggle.evaluate((node: HTMLButtonElement) => node.click());
		await page.getByLabel("Disabled state").filter({ hasText: "false" }).waitFor();
		await page.clock.runFor(1000);
		expect(await tips()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
