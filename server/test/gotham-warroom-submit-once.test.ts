import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("submitting the add task and log forms twice in one tick adds one entry", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	let room = { id: "garden", title: "Garden", status: "active", tasks: [], members: [], objects: [], log: [], createdAt: "2026-01-01", updatedAt: "2026-01-02" };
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
		await page.getByLabel("Add a task").fill("Water beds");
		const taskSaved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/rooms/garden") && response.ok());
		await page.getByRole("button", { name: "Add", exact: true }).evaluate((button) => {
			(button as HTMLButtonElement).click();
			(button as HTMLButtonElement).click();
		});
		await taskSaved;
		expect(room.tasks.map((task: { text: string }) => task.text)).toEqual(["Water beds"]);
		await page.getByRole("navigation").getByRole("button", { name: "Log", exact: true }).click();
		await page.getByLabel("Log an update").fill("Checked beds");
		const updateSaved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/rooms/garden") && response.ok());
		await page.getByRole("button", { name: "Log", exact: true }).last().evaluate((button) => {
			(button as HTMLButtonElement).click();
			(button as HTMLButtonElement).click();
		});
		await updateSaved;
		expect(room.log.filter((entry: { text: string }) => entry.text === "Checked beds")).toHaveLength(1);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
