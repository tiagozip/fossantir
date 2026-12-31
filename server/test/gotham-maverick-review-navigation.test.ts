import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("late saves cannot replace linked reviews and leaving a saved review starts a new draft", async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-state.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing browser bundle");
	const js = await output.text();
	const saveGate = Promise.withResolvers<void>();
	const loadGate = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path.endsWith("/objects/airports")) return Response.json({ data: [{ __apiName: "airports", __primaryKey: "one", __title: "First airport", lat: 40, lon: -74 }] });
		if (path.endsWith("/gotham/api/v1/detections") && request.method === "POST") {
			const body = await request.json();
			await saveGate.promise;
			return Response.json({ ...body, id: "old-review", updatedAt: "2026-11-30T10:00:00.000Z" });
		}
		if (path.endsWith("/gotham/api/v1/detections/new-review")) {
			await loadGate.promise;
			return Response.json({ id: "new-review", title: "New review", updatedAt: "2026-11-30T10:00:00.000Z", images: {} });
		}
		if (path.includes("/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("https://**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
		await page.goto(`http://localhost:${server.port}/workspace/maverick`);
		await page.locator(".gx-mv-card").first().waitFor();
		await page.locator(".gx-mv-transport").getByRole("button", { name: "Confirm" }).click();
		await page.getByText("Saving…").waitFor();
		await page.evaluate(() => {
			history.pushState({}, "", "?review=new-review");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		saveGate.resolve();
		await page.waitForTimeout(200);
		expect(new URL(page.url()).searchParams.get("review")).toBe("new-review");
		loadGate.resolve();
		await page.waitForFunction(() => document.querySelectorAll(".gx-mv-card-accepted").length === 0);
		expect(new URL(page.url()).searchParams.get("review")).toBe("new-review");
		await page.evaluate(() => {
			history.pushState({}, "", location.pathname);
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.locator(".gx-mv-transport").getByRole("button", { name: "Confirm" }).click();
		await page.waitForFunction(() => new URLSearchParams(location.search).get("review") === "old-review");
		expect(await page.locator(".gx-mv-card-accepted").count()).toBe(1);
	} finally {
		saveGate.resolve();
		loadGate.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);
