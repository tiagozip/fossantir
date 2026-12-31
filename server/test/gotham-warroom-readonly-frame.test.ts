import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps the read-only room title and status visible on one toolbar row", async () => {
	const built = await Bun.build({ entrypoints: [new URL("server/test/fixtures/warroom-flows.tsx", root).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const js = built.outputs.find((output) => output.path.endsWith(".js"));
	const own = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!js || !own) throw new Error("Missing War Room assets");
	const room = { id: "public-room", title: "Quarterly maintenance review", status: "monitoring", tasks: [{ id: "t-1", text: "Check feed", owner: "user-1", done: false }], members: ["user-1"], objects: [{ type: "asset", pk: "a-1", title: "Pump one" }], log: [{ id: "l-1", at: "2025-01-02T10:00:00Z", author: "user-1", text: "Room opened" }], createdAt: "2025-01-02", updatedAt: "2025-01-02" };
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(own, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
			if (path === "/gotham/api/v1/rooms/public-room") return Response.json(room);
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root" data-public-token="sample"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=public-room`);
		const header = page.locator(".gx-wr-head");
		await header.getByRole("button", { name: "Tasks", exact: true }).waitFor();
		await header.getByText("Monitoring", { exact: false }).waitFor();
		const members = header.getByRole("button", { name: "Room members" });
		expect(await members.isDisabled()).toBe(true);
		await members.click({ force: true });
		expect(await page.getByText("Room members", { exact: true }).count()).toBe(0);
		await header.getByRole("button", { name: "Tasks", exact: true }).click();
		const owner = page.getByRole("button", { name: "Owner user-1" });
		expect(await owner.isDisabled()).toBe(true);
		await owner.click({ force: true });
		expect(await page.getByText("Assign to", { exact: true }).count()).toBe(0);
		await header.getByRole("button", { name: "Log", exact: true }).click();
		expect(await page.locator(".gx-wr-log li").getAttribute("tabindex")).toBe("-1");
		await header.getByRole("button", { name: "Objects", exact: true }).click();
		expect(await page.locator(".gx-wr-object").getAttribute("tabindex")).toBe("-1");
		for (const [width, height] of [[320, 240], [768, 600], [1280, 600]] as const) {
			await page.setViewportSize({ width, height });
			const metrics = await header.evaluate((element) => {
				const title = element.querySelector(".gx-wr-title")?.getBoundingClientRect();
				const status = element.querySelector("span.gx-wr-filter")?.getBoundingClientRect();
				const box = element.getBoundingClientRect();
				return {
					headHeight: Math.round(box.height),
					titleWidth: title?.width ?? 0,
					titleHeight: title?.height ?? 0,
					statusHeight: status?.height ?? 0,
				};
			});
			expect(metrics.headHeight).toBe(40);
			expect(metrics.titleWidth).toBeGreaterThanOrEqual(150);
			expect(metrics.titleWidth).toBeLessThanOrEqual(260);
			expect(Math.round(metrics.titleHeight)).toBeLessThanOrEqual(24);
			expect(Math.round(metrics.statusHeight)).toBeLessThanOrEqual(24);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
