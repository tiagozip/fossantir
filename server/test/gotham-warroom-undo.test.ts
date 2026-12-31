import { expect, test } from "bun:test";
import { chromium } from "playwright";

const setup = async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	return { script, style };
};

const serve = (script: { text: () => Promise<string> }, style: { text: () => Promise<string> }, room: { id: string }) =>
	Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/users/me") return Response.json({ id: "me", username: "me", displayName: "Me" });
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
			if (path === `/gotham/api/v1/rooms/${(room as { id: string }).id}`) {
				if (request.method === "PUT") Object.assign(room, await request.json(), { revision: ((room as { revision: number }).revision ?? 0) + 1 });
				return Response.json(room);
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});

const makeRoom = (tasks: { id: string; text: string; owner: string; done: boolean }[]) => ({
	id: "garden",
	title: "Garden",
	status: "active",
	revision: 0,
	tasks,
	members: [],
	objects: [],
	log: [] as { text: string }[],
	createdAt: "2026-01-01",
	updatedAt: "2026-01-02",
});

test("undo restores a deleted task at its position", async () => {
	const { script, style } = await setup();
	const room = makeRoom([
		{ id: "a", text: "Alpha", owner: "", done: false },
		{ id: "b", text: "Bravo", owner: "", done: false },
		{ id: "c", text: "Charlie", owner: "", done: false },
	]);
	const server = serve(script, style, room);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=garden`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.locator(".gx-wr-table tr", { hasText: "Bravo" }).getByLabel("Delete Bravo").click();
		for (let waited = 0; room.tasks.length > 2 && waited < 10_000; waited += 100) await Bun.sleep(100);
		expect(room.tasks.map((t) => t.id)).toEqual(["a", "c"]);
		await page.getByRole("button", { name: "Undo", exact: true }).click();
		for (let waited = 0; room.tasks.length < 3 && waited < 10_000; waited += 100) await Bun.sleep(100);
		expect(room.tasks.map((t) => t.id)).toEqual(["a", "b", "c"]);
		expect(room.log.map((entry) => entry.text)).toEqual(["Deleted task Bravo", "Restored task Bravo"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});

test("undo restores every cleared completed task", async () => {
	const { script, style } = await setup();
	const room = makeRoom([
		{ id: "a", text: "Alpha", owner: "", done: true },
		{ id: "b", text: "Bravo", owner: "", done: false },
		{ id: "c", text: "Charlie", owner: "", done: true },
	]);
	const server = serve(script, style, room);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=garden`);
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Clear completed tasks" }).click();
		for (let waited = 0; room.tasks.length > 1 && waited < 10_000; waited += 100) await Bun.sleep(100);
		expect(room.tasks.map((t) => t.id)).toEqual(["b"]);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.getByRole("button", { name: "Undo", exact: true }).click();
		for (let waited = 0; room.tasks.length < 3 && waited < 10_000; waited += 100) await Bun.sleep(100);
		expect(room.tasks.map((t) => t.id)).toEqual(["a", "b", "c"]);
		expect(room.log.map((entry) => entry.text)).toEqual(["Cleared 2 completed tasks", "Restored 2 tasks"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
