import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a delayed assign to me updates the task's original room", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	const initial = (id: string, title: string) => ({ id, title, status: "active", tasks: [{ id: "shared", text: `${title} task`, owner: "", done: false }], members: [], objects: [], log: [], createdAt: "2026-01-01", updatedAt: "2026-01-02" });
	const rooms = [initial("first", "First room"), initial("second", "Second room")];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: rooms });
			if (path.startsWith("/gotham/api/v1/rooms/")) {
				const room = rooms.find((r) => path.endsWith(`/${r.id}`));
				if (!room) return new Response("Not found", { status: 404 });
				if (request.method === "PUT") Object.assign(room, await request.json());
				return Response.json(room);
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	let resolveMe: (() => void) | undefined;
	try {
		const page = await browser.newPage();
		const releaseMe = new Promise<void>((resolve) => { resolveMe = resolve; });
		let requested: (() => void) | undefined;
		const meRequested = new Promise<void>((resolve) => { requested = resolve; });
		await page.route("**/gotham/api/users/me", async (route) => {
			requested?.();
			await releaseMe;
			await route.fulfill({ json: { id: "me", username: "me", displayName: "Me" } });
		});
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=first`);
		await meRequested;
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.locator(".gx-wr-table tr", { hasText: "First room task" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Assign to me" }).click();
		await page.getByRole("button", { name: /First room/ }).first().click();
		await page.getByRole("menuitemradio", { name: "Second room" }).click();
		expect(new URL(page.url()).searchParams.get("room")).toBe("second");
		resolveMe?.();
		for (let waited = 0; rooms[0].tasks[0].owner !== "me" && waited < 15_000; waited += 100) await Bun.sleep(100);
		await page.waitForTimeout(750);
		expect(rooms[0].tasks[0].owner).toBe("me");
		expect(rooms[1].tasks[0].owner).toBe("");
		expect(rooms[0].log.map((entry) => entry.text)).toEqual(["First room task assigned to Me"]);
		expect(rooms[1].log).toEqual([]);
	} finally {
		resolveMe?.();
		await browser.close();
		server.stop(true);
	}
});
