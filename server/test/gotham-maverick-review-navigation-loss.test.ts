import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["before", "after"])("Back %s the first create resolves restores the original review across app mounts", async (timing) => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-route.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing browser bundle");
	const js = await output.text();
	const gate = Promise.withResolvers<void>();
	const writes: { method: string; images: Record<string, Array<{ status: string }>> }[] = [];
	let reviewId = "";
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path.endsWith("/objects/airports")) return Response.json({ data: [
			{ __apiName: "airports", __primaryKey: "one", __title: "First airport", lat: 40, lon: -74 },
			{ __apiName: "airports", __primaryKey: "two", __title: "Second airport", lat: 41, lon: -73 },
		] });
		if (path.endsWith("/gotham/api/v1/detections") && request.method === "POST") {
			const body = await request.json();
			writes.push({ method: "POST", images: body.images });
			await gate.promise;
			reviewId = "review-1";
			return Response.json({ ...body, id: reviewId, updatedAt: "2026-11-30T10:00:00.000Z" });
		}
		if (path.endsWith("/gotham/api/v1/detections/review-1") && request.method === "PUT") {
			const body = await request.json();
			writes.push({ method: "PUT", images: body.images });
			return Response.json({ ...body, id: reviewId, updatedAt: "2026-11-30T10:00:01.000Z" });
		}
		if (path.includes("/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP maverick.test 127.0.0.1", "--no-proxy-server"] });
	try {
		const page = await browser.newPage();
		await page.route("https://**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
		await page.goto(`http://maverick.test:${server.port}/workspace/maverick`);
		expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
		await page.locator(".gx-mv-card").first().waitFor();
		const confirm = page.locator(".gx-mv-transport").getByRole("button", { name: "Confirm" });
		const confirmPending = async () => {
			await page.locator(".gx-mv-card-pending .gx-mv-card-head").first().click();
			await confirm.click();
		};
		await confirm.click();
		await page.getByText("Saving…").waitFor({ timeout: 5000 });
		await page.getByRole("button", { name: "Next image", exact: true }).click();
		await confirm.click();
		await page.getByRole("button", { name: "Open dossier", exact: true }).click();
		await page.getByTestId("destination").waitFor();
		expect(await page.locator(".gx-mv-card").count()).toBe(0);
		const destination = page.url();
		expect(new URL(destination).search).toBe("?object=airports/two");
		if (timing === "before") {
			await page.goBack();
			await page.locator(".gx-mv-card-accepted").first().waitFor();
			expect(new URL(page.url()).searchParams.has("review")).toBe(false);
			await confirmPending();
		}
		const update = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/gotham/api/v1/detections/review-1"));
		gate.resolve();
		await update;
		expect(writes.slice(0, 2).map((write) => write.method)).toEqual(["POST", "PUT"]);
		const statuses = Object.values(writes[1].images).flat().map((box) => box.status);
		expect(statuses.filter((status) => status === "accepted").length).toBe(2);
		for (const id of ["airports/one", "airports/two"]) {
			expect(writes[1].images[id].filter((box) => box.status === "accepted")).toHaveLength(1);
		}
		if (timing === "after") {
			expect(page.url()).toBe(destination);
			await page.goBack();
		}
		await page.waitForFunction(() => new URLSearchParams(location.search).get("review") === "review-1");
		await page.locator(".gx-mv-card-accepted").first().waitFor();
		if (timing === "after") {
			const resumedUpdate = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/gotham/api/v1/detections/review-1"));
			await confirmPending();
			await resumedUpdate;
		}
		expect(writes.map((write) => write.method)).toEqual(["POST", "PUT", "PUT"]);
		expect(Object.values(writes[2].images).flat().filter((box) => box.status === "accepted")).toHaveLength(3);
		await page.goForward();
		await page.getByTestId("destination").waitFor();
		expect(page.url()).toBe(destination);
	} finally {
		gate.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);
