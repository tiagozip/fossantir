import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a task hidden by the owner filter is not acted on by keyboard shortcuts", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	let room = {
		id: "garden",
		title: "Garden",
		status: "active",
		tasks: [
			{ id: "t1", text: "Alpha", owner: "bob", done: false },
			{ id: "t2", text: "Bravo", owner: "gardener", done: false },
		],
		members: [],
		objects: [],
		log: [],
		createdAt: "2026-01-01",
		updatedAt: "2026-01-02",
	};
	const mutations: string[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/users/me") return Response.json({ id: "gardener", username: "gardener", displayName: "Gardener" });
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
			if (path === "/gotham/api/v1/rooms/garden") {
				if (request.method === "PUT") {
					room = { ...room, ...(await request.json()) };
					mutations.push("PUT");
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
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.getByText("Alpha", { exact: true }).click();
		await page.locator(".gx-wr-facet", { hasText: "Gardener" }).click();
		await page.getByText("Alpha", { exact: true }).waitFor({ state: "hidden" });
		await page.keyboard.press("Delete");
		await page.keyboard.press("x");
		await page.waitForTimeout(700);
		expect(mutations).toEqual([]);
		expect(room.tasks.map((task) => [task.text, task.done])).toEqual([["Alpha", false], ["Bravo", false]]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
