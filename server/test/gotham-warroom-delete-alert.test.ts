import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("the room delete alert cancels on Escape, ignores Escape mid-delete and deletes once", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	const room = { id: "garden", title: "Garden", status: "active", tasks: [], members: [], objects: [], log: [], createdAt: "2026-01-01", updatedAt: "2026-01-02" };
	let deletes = 0;
	let removed = false;
	const gate = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/users/me") return Response.json({ id: "g", username: "g", displayName: "G" });
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: removed ? [] : [room] });
			if (path === "/gotham/api/v1/rooms/garden") {
				if (request.method === "DELETE") {
					deletes++;
					await gate.promise;
					removed = true;
				}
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
		const alert = page.locator(".bp6-alert");
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Delete room" }).click();
		await alert.waitFor();
		await page.keyboard.press("Escape");
		await alert.waitFor({ state: "hidden", timeout: 3000 });
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Delete room" }).click();
		await alert.waitFor();
		const confirm = page.getByRole("button", { name: "Delete room", exact: true });
		await confirm.evaluate((button) => {
			(button as HTMLButtonElement).click();
			(button as HTMLButtonElement).click();
		});
		await page.waitForTimeout(300);
		await page.keyboard.press("Escape");
		await page.waitForTimeout(300);
		expect(await alert.count()).toBe(1);
		gate.resolve();
		await page.getByText("No room open", { exact: true }).waitFor();
		expect(deletes).toBe(1);
	} finally {
		gate.resolve();
		await browser.close();
		server.stop(true);
	}
});
