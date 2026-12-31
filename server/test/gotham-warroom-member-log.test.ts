import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("adding and removing a room member logs the change", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	let room = {
		id: "garden",
		title: "Garden",
		status: "active",
		tasks: [],
		members: ["gardener"],
		objects: [],
		log: [],
		createdAt: "2026-01-01",
		updatedAt: "2026-01-02",
	};
	const people = [
		{ id: "gardener", username: "gardener", displayName: "Gardener", email: "" },
		{ id: "bob", username: "bob", displayName: "Bob", email: "" },
	];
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
				if (request.method === "PUT") room = { ...room, ...(await request.json()) };
				return Response.json(room);
			}
			if (path === "/gotham/api/users") {
				const q = (url.searchParams.get("q") ?? "").toLowerCase();
				return Response.json({ data: people.filter((p) => p.displayName.toLowerCase().includes(q)) });
			}
			if (path === "/gotham/api/groups") return Response.json({ data: [] });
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
		const input = page.getByLabel("Add people or groups");
		await input.fill("Bob");
		const added = page.waitForResponse((response) => response.request().method() === "PUT");
		await page.getByRole("option", { name: "Bob" }).click();
		await added;
		await page.getByRole("navigation").getByRole("button", { name: "Log", exact: true }).click();
		await page.getByText("Added Bob to the room", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Room members" }).click();
		const removed = page.waitForResponse((response) => response.request().method() === "PUT");
		await page.locator(".bp6-tag", { hasText: "Bob" }).getByLabel("Remove tag").click();
		await removed;
		await page.getByRole("navigation").getByRole("button", { name: "Log", exact: true }).click();
		await page.getByText("Removed Bob from the room", { exact: true }).waitFor();
		expect(room.members).toEqual(["gardener"]);
		expect(room.log.map((entry: { text: string }) => entry.text)).toEqual(["Added Bob to the room", "Removed Bob from the room"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
