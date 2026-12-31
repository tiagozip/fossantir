import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("keyboard task selection scrolls the picked row into view", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	const tasks = Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, text: `Task ${i}`, owner: "", done: false }));
	const room = { id: "long", title: "Long", status: "active", tasks, members: [], objects: [], log: [], createdAt: "2026-01-01", updatedAt: "2026-01-02" };
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/users/me") return Response.json({ id: "u", username: "u", displayName: "U" });
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
			if (path === "/gotham/api/v1/rooms/long") return Response.json(room);
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1000, height: 500 } });
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=long`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.getByText("Task 0", { exact: true }).waitFor();
		for (let i = 0; i < 40; i++) await page.keyboard.press("j");
		const visible = await page.locator(".gx-wr-picked").evaluate((row) => {
			const box = row.getBoundingClientRect();
			return box.top >= 0 && box.bottom <= innerHeight;
		});
		expect(visible).toBe(true);
		for (let i = 0; i < 40; i++) await page.keyboard.press("k");
		const back = await page.locator(".gx-wr-picked").evaluate((row) => {
			const box = row.getBoundingClientRect();
			return box.top >= 0 && box.bottom <= innerHeight;
		});
		expect(back).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
