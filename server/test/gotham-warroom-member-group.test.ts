import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("adding a group names every new member in the log", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	let room = {
		id: "garden",
		title: "Garden",
		status: "active",
		revision: 0,
		tasks: [],
		members: ["gardener"],
		objects: [],
		log: [] as { text: string }[],
		createdAt: "2026-01-01",
		updatedAt: "2026-01-02",
	};
	const people = [
		{ id: "gardener", username: "gardener", displayName: "Gardener", email: "" },
		{ id: "ada", username: "ada", displayName: "Ada Lowe", email: "" },
		{ id: "bo", username: "bo", displayName: "Bo Chen", email: "" },
		{ id: "cy", username: "cy", displayName: "Cy Marsh", email: "" },
	];
	const crew = { id: "crew", name: "Ground crew", members: people.slice(1) };
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			const path = url.pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/users/me") return Response.json(people[0]);
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
			if (path === "/gotham/api/v1/rooms/garden") {
				if (request.method === "PUT") room = { ...room, ...(await request.json()), revision: room.revision + 1 };
				return Response.json(room);
			}
			if (path === "/gotham/api/users") {
				const q = (url.searchParams.get("q") ?? "").toLowerCase();
				return Response.json({ data: people.filter((p) => p.displayName.toLowerCase().includes(q)) });
			}
			if (path === "/gotham/api/groups") {
				const q = (url.searchParams.get("q") ?? "").toLowerCase();
				return Response.json({ data: crew.name.toLowerCase().includes(q) ? [crew] : [] });
			}
			if (path === "/gotham/api/users/resolve") {
				const { keys } = (await request.json()) as { keys: string[] };
				return Response.json({ data: Object.fromEntries(people.filter((p) => keys.includes(p.id)).map((p) => [p.id, p])) });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=garden`);
		await page.getByRole("button", { name: "Room members" }).click();
		await page.getByLabel("Add people or groups").fill("Ground");
		const added = page.waitForResponse((response) => response.request().method() === "PUT");
		await page.getByRole("option", { name: /Ground crew/ }).click();
		await added;
		expect(room.members).toEqual(["gardener", "ada", "bo", "cy"]);
		expect(room.log.map((entry) => entry.text)).toEqual(["Added Ada Lowe, Bo Chen and Cy Marsh to the room"]);
		await page.getByRole("navigation").getByRole("button", { name: "Log", exact: true }).click();
		await page.getByText("Added Ada Lowe, Bo Chen and Cy Marsh to the room", { exact: true }).waitFor();
	} finally {
		await browser.close();
		server.stop(true);
	}
});
