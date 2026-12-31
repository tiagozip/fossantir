import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("renaming a task preserves another editor's added task after revision recovery", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	const room = {
		id: "shared",
		title: "Shared room",
		status: "active",
		revision: 0,
		tasks: [{ id: "t1", text: "Check pump", owner: "", done: false }],
		members: [],
		objects: [],
		log: [] as { text: string }[],
		createdAt: "2026-01-01",
		updatedAt: "2026-01-01",
	};
	let puts = 0;
	let conflicted = false;
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/users/me") return Response.json({ id: "me", username: "me", displayName: "Me" });
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
			if (path === "/gotham/api/v1/rooms/shared") {
				if (request.method === "PUT") {
					puts++;
					const incoming = await request.json();
					if (!conflicted) {
						conflicted = true;
						room.revision = 1;
						room.tasks = [...room.tasks, { id: "fromOther", text: "Added elsewhere", owner: "", done: false }];
						return Response.json({ errorCode: "CONFLICT", errorName: "Gotham:RoomRevisionConflict", parameters: {} }, { status: 409 });
					}
					Object.assign(room, incoming, { revision: room.revision + 1 });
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
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=shared`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.locator(".gx-wr-table tr", { hasText: "Check pump" }).locator("td").nth(1).dblclick();
		await page.locator(".gx-wr-table input").fill("Inspect pump");
		await page.locator(".gx-wr-table input").press("Enter");
		for (let waited = 0; puts < 2 && waited < 10_000; waited += 100) await Bun.sleep(100);
		expect(puts).toBeGreaterThanOrEqual(2);
		expect(room.tasks.find((t) => t.id === "t1")?.text).toBe("Inspect pump");
		expect(room.tasks.some((t) => t.id === "fromOther")).toBe(true);
		expect(room.log.map((entry: { text: string }) => entry.text)).toEqual(["Renamed task Check pump to Inspect pump"]);
		await page.getByRole("button", { name: "Log", exact: true }).click();
		await page.getByText("Renamed task Check pump to Inspect pump", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.locator(".gx-wr-table tr", { hasText: "Added elsewhere" }).waitFor();
	} finally {
		await browser.close();
		server.stop(true);
	}
});
