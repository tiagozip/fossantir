import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Rename in the task context menu leaves the editor open and focused", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	let room = { id: "garden", title: "Garden", status: "active", tasks: [{ id: "t1", text: "Alpha", owner: "", done: false }], members: [], objects: [], log: [], createdAt: "2026-01-01", updatedAt: "2026-01-02" };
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
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.getByText("Alpha", { exact: true }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
		const input = page.getByLabel("Rename Alpha");
		await input.waitFor();
		await page.waitForTimeout(400);
		expect(await input.count()).toBe(1);
		expect(await input.evaluate((node) => node === document.activeElement)).toBe(true);
		await input.fill("Alpha two");
		const saved = page.waitForResponse((response) => response.request().method() === "PUT");
		await input.press("Enter");
		await saved;
		expect(room.tasks[0].text).toBe("Alpha two");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
