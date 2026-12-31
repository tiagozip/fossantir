import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a public room does not consume shortcuts for unavailable task actions", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const js = built.outputs.find((output) => output.path.endsWith(".js"));
	const css = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!js || !css) throw new Error("Missing War Room assets");
	const room = { id: "public-room", title: "Public room", status: "active", tasks: [{ id: "a", text: "Alpha", owner: "", done: false }], members: [], objects: [], log: [], createdAt: "2026-01-01", updatedAt: "2026-01-02" };
	let writes = 0;
	const server = Bun.serve({ port: 0, async fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/fixture.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/users/me") return Response.json({ id: "me", username: "me", displayName: "Me" });
		if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
		if (path === "/gotham/api/v1/rooms/public-room") {
			if (request.method === "PUT") writes++;
			return Response.json(room);
		}
		if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root" data-public-token="sample"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=public-room`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.locator(".gx-wr-task-text", { hasText: "Alpha" }).click();
		await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
		const shortcuts = await page.evaluate(() => {
			const keys = [{ key: "n" }, { key: "ContextMenu" }, { key: "F10", shiftKey: true }, { key: "F2" }];
			return keys.map((key) => document.body.dispatchEvent(new KeyboardEvent("keydown", { ...key, bubbles: true, cancelable: true })));
		});
		expect(shortcuts).toEqual([true, true, true, true]);
		await page.keyboard.press("F2");
		expect(await page.locator(".gx-wr-task-text input").count()).toBe(0);
		await page.keyboard.press("x");
		await page.keyboard.press("Delete");
		expect(room.tasks.map((task) => [task.text, task.done])).toEqual([["Alpha", false]]);
		expect(writes).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
