import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("task shortcuts yield while an interactive control has keyboard focus", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const js = built.outputs.find((output) => output.path.endsWith(".js"));
	const css = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!js || !css) throw new Error("Missing War Room assets");
	const room = { id: "focus", title: "Focus room", status: "active", tasks: [{ id: "t1", text: "Alpha", owner: "", done: false }], members: [], objects: [], log: [], createdAt: "2026-01-01", updatedAt: "2026-01-02" };
	let writes = 0;
	const server = Bun.serve({ port: 0, async fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/fixture.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/users/me") return Response.json({ id: "me", username: "me", displayName: "Me" });
		if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
		if (path === "/gotham/api/v1/rooms/focus") {
			if (request.method === "PUT") { writes++; Object.assign(room, await request.json()); }
			return Response.json(room);
		}
		if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=focus`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.locator(".gx-wr-task-text", { hasText: "Alpha" }).click();
		await page.getByRole("button", { name: "Log", exact: true }).focus();
		await page.keyboard.press("x");
		await page.keyboard.press("Delete");
		await page.keyboard.press("n");
		await page.waitForTimeout(650);
		expect(room.tasks.map((task) => task.text)).toEqual(["Alpha"]);
		expect(room.tasks[0].done).toBe(false);
		expect(writes).toBe(0);
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Log");
		await page.getByRole("button", { name: "Log", exact: true }).evaluate((button) => (button as HTMLElement).blur());
		await page.keyboard.press("x");
		await page.waitForTimeout(650);
		expect(room.tasks[0].done).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
