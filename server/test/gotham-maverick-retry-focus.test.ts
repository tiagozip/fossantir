import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("keyboard retry retains focus through failure and hands it to the empty panel", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-state.tsx`], target: "browser" });
	const output = build.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing browser build");
	const js = await output.text();
	const server = Bun.serve({ port: 0, fetch: (request) => new URL(request.url).pathname === "/app.js" ? new Response(js, { headers: { "content-type": "application/javascript" } }) : new Response('<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } }) });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const endpoint = "**/api/v2/ontologies/fossantir/objects/*?pageSize=*";
		await page.route(endpoint, (route) => route.fulfill({ status: 503 }));
		await page.goto(`http://localhost:${server.port}/workspace/maverick`);
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		await retry.waitFor();
		await retry.focus();
		await page.keyboard.press("Enter");
		await retry.waitFor();
		expect(await retry.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await retry.getAttribute("aria-busy")).toBe("false");
		expect(await retry.evaluate((el) => el.classList.contains("bp6-disabled"))).toBe(false);
		await page.unroute(endpoint);
		const gate = Promise.withResolvers<void>();
		const started = Promise.withResolvers<void>();
		let requests = 0;
		await page.route(endpoint, async (route) => {
			requests++;
			if (requests === 3) started.resolve();
			await gate.promise;
			await route.fulfill({ json: { data: [] } });
		});
		await page.keyboard.press("Enter");
		await page.getByRole("status", { name: "Loading images" }).waitFor();
		await started.promise;
		expect(await retry.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await retry.getAttribute("aria-disabled")).toBe("true");
		expect(await retry.getAttribute("aria-busy")).toBe("true");
		expect(await retry.evaluate((el) => el.classList.contains("bp6-disabled"))).toBe(true);
		await page.keyboard.press("Enter");
		gate.resolve();
		const panel = page.getByRole("complementary", { name: "Detections" });
		await panel.waitFor();
		expect(await panel.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(requests).toBe(3);
		await page.unroute(endpoint);
		await page.route(endpoint, (route) => route.fulfill({ status: 503 }));
		await page.reload();
		await retry.waitFor();
		await page.unroute(endpoint);
		const later = Promise.withResolvers<void>();
		await page.route(endpoint, async (route) => { await later.promise; await route.fulfill({ json: { data: [] } }); });
		await retry.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("status", { name: "Loading images" }).waitFor();
		await page.evaluate(() => {
			const other = document.createElement("button");
			other.textContent = "Outside review";
			document.body.append(other);
			other.focus();
		});
		later.resolve();
		await panel.waitFor();
		expect(await page.getByRole("button", { name: "Outside review" }).evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
