import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a failed linked review can retry without creating or replacing its review", async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-state.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing browser bundle");
	const js = await output.text();
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	let fail = true;
	let writes = 0;
	let reads = 0;
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objects/airports")) return Response.json({ data: [{ __apiName: "airports", __primaryKey: "one", __title: "First airport", lat: 40, lon: -74 }] });
		if (path.includes("/gotham/api/v1/detections") && request.method !== "GET") writes++;
		if (path.endsWith("/gotham/api/v1/detections/linked")) {
			reads++;
			if (fail) return Response.json({ error: "offline" }, { status: 503 });
			return Response.json({ id: "linked", title: "Linked review", updatedAt: "2026-11-30T10:00:00.000Z", images: { "airports/one": [{ id: "airports/one#0", label: "Aircraft", status: "accepted" }] } });
		}
		if (path.includes("/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 320 } });
		await page.route("https://**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
		await page.goto(`http://localhost:${server.port}/workspace/maverick?review=linked`);
		await page.getByRole("alert").getByText("Could not load review").waitFor({ timeout: 5000 });
		await page.addStyleTag({ content: "html.bp6-dark body.bp6-dark .gx-mv-panel{width:260px}" });
		const footer = page.locator(".gx-mv-panel-foot");
		expect(await footer.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		expect(await page.getByRole("button", { name: "Open dossier" }).count()).toBe(0);
		await page.locator(".gx-mv-transport").getByRole("button", { name: "Confirm" }).click();
		expect(writes).toBe(0);
		await page.getByRole("button", { name: "Retry loading review" }).click();
		await page.getByRole("alert").getByText("Could not load review").waitFor();
		expect(reads).toBe(2);
		fail = false;
		await page.getByRole("button", { name: "Retry loading review" }).click();
		await page.locator(".gx-mv-card-accepted").waitFor();
		expect(new URL(page.url()).searchParams.get("review")).toBe("linked");
		expect(writes).toBe(0);
		expect(reads).toBe(3);
		expect(await page.getByRole("button", { name: "Retry loading review" }).count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
