import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a task added while an owner filter is on stays visible under that owner", async () => {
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
			{ id: "t1", text: "Check seeds", owner: "bob", done: false },
			{ id: "t2", text: "Water beds", owner: "gardener", done: false },
		],
		members: [],
		objects: [{ type: "Supplier", pk: "north", title: "North supplier" }],
		log: [],
		createdAt: "2026-01-01",
		updatedAt: "2026-01-02",
	};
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
		await page.locator(".gx-wr-facet", { hasText: "bob" }).click();
		await page.getByText("Check seeds", { exact: true }).waitFor();
		expect(await page.getByText("Water beds", { exact: true }).count()).toBe(0);
		const add = page.getByLabel("Add a task");
		expect(await add.getAttribute("placeholder")).toBe("Add a task for bob");
		await add.fill("Order mulch");
		const saved = page.waitForResponse((response) => response.request().method() === "PUT");
		await add.press("Enter");
		await saved;
		await page.getByText("Order mulch", { exact: true }).waitFor();
		expect(room.tasks.find((task) => task.text === "Order mulch")?.owner).toBe("bob");
		await page.getByRole("button", { name: "Clear owner filter" }).click();
		await page.getByRole("button", { name: "Objects", exact: true }).click();
		await page.getByRole("button", { name: "Open North supplier" }).click();
		const objectSaved = page.waitForResponse((response) => response.request().method() === "PUT");
		await page.getByRole("menuitem", { name: "Add as a task" }).click();
		await objectSaved;
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		expect(await page.locator("tr", { hasText: "North supplier" }).count()).toBe(1);
		expect(room.tasks.find((task) => task.text === "North supplier")?.owner).toBe("gardener");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
