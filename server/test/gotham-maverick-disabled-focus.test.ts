import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("disabling the focused review or transport control hands focus back to the review instead of body", async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-state.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing browser bundle");
	const js = await output.text();
	let storedImages: Record<string, unknown> = {};
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path.endsWith("/objects/airports")) {
				return Response.json({
					data: [
						{ __apiName: "airports", __primaryKey: "one", __title: "First airport", lat: 40, lon: -74 },
						{ __apiName: "airports", __primaryKey: "two", __title: "Second airport", lat: 41, lon: -73 },
					],
				});
			}
			if (path.endsWith("/gotham/api/v1/detections/draft-review") && request.method === "GET") {
				return Response.json({ id: "draft-review", title: "Detection review", images: storedImages, updatedAt: "2026-11-30T10:00:00.000Z" });
			}
			if (path.includes("/gotham/api/v1/detections") && (request.method === "POST" || request.method === "PUT")) {
				const body = (await request.json()) as { images?: Record<string, unknown> };
				if (body.images) storedImages = body.images;
				return Response.json({ id: "draft-review", title: "Detection review", images: storedImages, updatedAt: "2026-11-30T10:00:00.000Z" });
			}
			if (path.includes("/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><body class="bp6-dark"><input aria-label="Outside"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', {
				headers: { "content-type": "text/html" },
			});
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("https://**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
		await page.goto(`http://localhost:${server.port}/workspace/maverick`);
		const cards = page.locator(".gx-mv-card-head");
		await cards.nth(1).waitFor();

		const sendToGaia = page.getByRole("button", { name: "Send to Gaia", exact: true });
		await page.evaluate(() => {
			history.pushState({}, "", location.pathname);
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.keyboard.press("a");
		await page.waitForFunction(() => new URLSearchParams(location.search).get("review") === "draft-review");
		expect(await sendToGaia.isEnabled()).toBe(true);
		await sendToGaia.focus();
		await page.goBack();
		await page.waitForFunction(() => location.search === "");
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await sendToGaia.isDisabled()).toBe(true);
		expect(await page.locator(".gx-mv-card.gx-on .gx-mv-card-head").evaluate((element) => element === document.activeElement)).toBe(true);

		await page.goForward();
		await page.locator(".gx-mv-panel-head button:not(:disabled)").waitFor();
		expect(await sendToGaia.isEnabled()).toBe(true);
		const outside = page.getByRole("textbox", { name: "Outside" });
		await outside.focus();
		await page.goBack();
		await page.waitForFunction(() => location.search === "");
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await outside.evaluate((element) => element === document.activeElement)).toBe(true);

		await page.goForward();
		await page.locator(".gx-mv-panel-head button:not(:disabled)").waitFor();
		await cards.first().click();
		await sendToGaia.focus();
		await page.keyboard.press("u");
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await sendToGaia.isDisabled()).toBe(true);
		expect(await page.locator(".gx-mv-card.gx-on .gx-mv-card-head").evaluate((element) => element === document.activeElement)).toBe(true);

		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Confirm all shown", exact: true }).click();
		await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
		await page.keyboard.press("u");
		await page.keyboard.press("n");
		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Confirm all shown", exact: true }).click();
		await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
		await page.keyboard.press("u");

		await page.getByRole("button", { name: "All images", exact: true }).click();
		await page.getByRole("menuitem", { name: "Unreviewed", exact: true }).click();
		await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
		expect(await page.locator(".gx-mv-thumb").count()).toBe(2);
		await page.keyboard.press("n");
		const previous = page.getByRole("button", { name: "Previous image", exact: true });
		expect(await previous.isEnabled()).toBe(true);
		await previous.focus();
		await page.keyboard.press("a");
		await page.waitForFunction(() => document.querySelectorAll(".gx-mv-thumb").length === 1);
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await previous.isDisabled()).toBe(true);
		expect(await page.locator(".gx-mv-card.gx-on .gx-mv-card-head").evaluate((element) => element === document.activeElement)).toBe(true);

		const transportConfirm = page.locator(".gx-mv-transport").getByRole("button", { name: "Confirm", exact: true });
		expect(await transportConfirm.isEnabled()).toBe(true);
		await transportConfirm.focus();
		await page.keyboard.press("Enter");
		await page.getByText("No images match this view", { exact: true }).waitFor();
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await transportConfirm.isDisabled()).toBe(true);
		const panel = page.getByRole("complementary", { name: "Detections" });
		expect(await panel.evaluate((element) => element === document.activeElement)).toBe(true);

		await page.getByRole("button", { name: "Show all images", exact: true }).click();
		await page.keyboard.press("u");
		await page.getByRole("button", { name: "All images", exact: true }).click();
		await page.getByRole("menuitem", { name: "Unreviewed", exact: true }).click();
		await page.locator(".bp6-popover [role=menu]").waitFor({ state: "detached" });
		const transportDismiss = page.locator(".gx-mv-transport").getByRole("button", { name: "Dismiss", exact: true });
		expect(await transportDismiss.isEnabled()).toBe(true);
		await transportDismiss.focus();
		await page.keyboard.press("Space");
		await page.getByText("No images match this view", { exact: true }).waitFor();
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await transportDismiss.isDisabled()).toBe(true);
		expect(await panel.evaluate((element) => element === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 360_000);
