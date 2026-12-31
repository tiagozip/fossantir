import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Home and End pick the first and last task", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const js = built.outputs.find((output) => output.path.endsWith(".js"));
	const css = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!js || !css) throw new Error("Missing War Room assets");
	const tasks = ["Alpha", "Bravo", "Charlie"].map((text, i) => ({ id: `t${i}`, text, owner: "", done: false }));
	const room = { id: "he", title: "Edge room", status: "active", tasks, members: [], objects: [], log: [], createdAt: "2026-01-01", updatedAt: "2026-01-02" };
	const server = Bun.serve({ port: 0, async fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/fixture.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/users/me") return Response.json({ id: "me", username: "me", displayName: "Me" });
		if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
		if (path === "/gotham/api/v1/rooms/he") return Response.json(room);
		if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=he`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		const picked = () => page.locator(".gx-wr-table tr.gx-wr-picked .gx-wr-task-text").textContent();
		await page.locator(".gx-wr-task-text", { hasText: "Bravo" }).click();
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.keyboard.press("End");
		expect(await picked()).toBe("Charlie");
		await page.keyboard.press("Home");
		expect(await picked()).toBe("Alpha");
		await page.getByRole("button", { name: "Log", exact: true }).focus();
		await page.keyboard.press("End");
		expect(await picked()).toBe("Alpha");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
