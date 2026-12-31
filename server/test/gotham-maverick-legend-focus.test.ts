import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("filtering out the last unreviewed image from the legend hands focus to the panel instead of body", async () => {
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
		await page.getByRole("button", { name: "All images", exact: true }).click();
		await page.getByRole("menuitem", { name: "Unreviewed", exact: true }).click();
		const checkboxes = page.locator(".gx-mv-legend input[type=checkbox]");
		const count = await checkboxes.count();
		for (let i = 0; i < count - 1; i++) {
			await checkboxes.nth(i).focus();
			await page.keyboard.press("Space");
			expect(await checkboxes.nth(i).evaluate((el) => el === document.activeElement)).toBe(true);
		}
		await checkboxes.nth(count - 1).focus();
		await page.keyboard.press("Space");
		await page.getByText("No images match this view", { exact: true }).waitFor();
		const panel = page.getByRole("complementary", { name: "Detections" });
		expect(await panel.evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
