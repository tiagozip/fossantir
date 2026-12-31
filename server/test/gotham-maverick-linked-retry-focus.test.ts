import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("linked review retry preserves keyboard focus through failure and success", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-state.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing fixture bundle");
	let response = Promise.withResolvers<boolean>();
	let started = Promise.withResolvers<void>();
	let reads = 0;
	let withImage = false;
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const server = Bun.serve({
		port: 0,
		idleTimeout: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (withImage && path.endsWith("/objects/airports")) return Response.json({ data: [{ __apiName: "airports", __primaryKey: "one", __title: "First airport", lat: 40, lon: -74 }] });
			if (path.includes("/objects/")) return Response.json({ data: [] });
			if (path.endsWith("/detections/linked")) {
				reads++;
				if (reads > 1) started.resolve();
				const success = reads > 1 && await response.promise;
				return success ? Response.json({ id: "linked", title: "Linked review", images: withImage ? { "airports/one": [{ id: "airports/one#0", label: "Aircraft", status: "accepted" }] } : {}, updatedAt: "2026-11-30T10:00:00.000Z" }) : Response.json({ error: "offline" }, { status: 503 });
			}
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><input aria-label="Outside"><div id="root" style="height:100vh"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 320 } });
		await page.route("https://**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
		await page.goto(`http://localhost:${server.port}/workspace/maverick?review=linked`, { waitUntil: "domcontentloaded" });
		await page.addStyleTag({ content: "html.bp6-dark body.bp6-dark .gx-mv-panel{width:260px}" });
		const retry = page.getByRole("button", { name: "Retry loading review" });
		await retry.waitFor();
		await retry.focus();
		await page.keyboard.press("Enter");
		await started.promise;
		expect(await retry.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await retry.getAttribute("aria-disabled")).toBe("true");
		expect(await retry.getAttribute("aria-busy")).toBe("true");
		expect(await page.locator(".gx-mv-panel-foot").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		await page.keyboard.press("Enter");
		expect(reads).toBe(2);
		response.resolve(false);
		await page.waitForFunction(() => document.querySelector('[aria-label="Retry loading review"]')?.getAttribute("aria-disabled") !== "true");
		expect(await retry.evaluate((element) => element === document.activeElement)).toBe(true);
		response = Promise.withResolvers<boolean>();
		started = Promise.withResolvers<void>();
		await page.keyboard.press("Enter");
		await started.promise;
		response.resolve(true);
		await retry.waitFor({ state: "detached" });
		expect(await page.getByRole("complementary", { name: "Detections" }).evaluate((element) => element === document.activeElement)).toBe(true);
		expect(new URL(page.url()).searchParams.get("review")).toBe("linked");
		expect(reads).toBe(3);

		reads = 0;
		response = Promise.withResolvers<boolean>();
		started = Promise.withResolvers<void>();
		await page.reload({ waitUntil: "domcontentloaded" });
		await retry.focus();
		await page.keyboard.press("Enter");
		await started.promise;
		const outside = page.getByRole("textbox", { name: "Outside" });
		await outside.focus();
		response.resolve(true);
		await retry.waitFor({ state: "detached" });
		expect(await outside.evaluate((element) => element === document.activeElement)).toBe(true);

		withImage = true;
		reads = 0;
		response = Promise.withResolvers<boolean>();
		started = Promise.withResolvers<void>();
		await page.reload({ waitUntil: "domcontentloaded" });
		await retry.focus();
		await page.keyboard.press("Enter");
		await started.promise;
		response.resolve(true);
		await page.locator(".gx-mv-card-accepted").waitFor();
		expect(await page.locator(".gx-mv-card.gx-on .gx-mv-card-head").evaluate((element) => element === document.activeElement)).toBe(true);
	} finally {
		response.resolve(false);
		await browser.close();
		server.stop(true);
	}
});
