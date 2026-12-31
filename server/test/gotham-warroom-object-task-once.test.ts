import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Add as a task adds one task per click, even when activated twice in one tick, and again later", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((o) => o.path.endsWith(".js"));
	const style = built.outputs.find((o) => o.path.endsWith(".css"));
	if (!script || !style) throw new Error("assets");
	let room = { id: "garden", title: "Garden", status: "active", tasks: [], members: [], objects: [{ type: "Supplier", pk: "north", title: "North supplier" }], log: [], createdAt: "2026-01-01", updatedAt: "2026-01-02" };
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/users/me") return Response.json({ id: "g", username: "g", displayName: "G" });
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
			if (path === "/gotham/api/v1/rooms/garden") {
				if (request.method === "PUT") room = { ...room, ...(await request.json()) };
				return Response.json(room);
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=garden`);
		await page.getByRole("button", { name: "Objects", exact: true }).click();
		await page.getByRole("button", { name: "Open North supplier" }).click();
		const saved = page.waitForResponse((response) => response.request().method() === "PUT");
		await page.getByRole("menuitem", { name: "Add as a task" }).evaluate((item) => {
			(item as HTMLElement).click();
			(item as HTMLElement).click();
		});
		await saved;
		await page.waitForTimeout(700);
		expect(room.tasks).toHaveLength(1);
		await page.waitForTimeout(1100);
		await page.getByRole("button", { name: "Open North supplier" }).click();
		const again = page.waitForResponse((response) => response.request().method() === "PUT");
		await page.getByRole("menuitem", { name: "Add as a task" }).click();
		await again;
		expect(room.tasks).toHaveLength(2);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
