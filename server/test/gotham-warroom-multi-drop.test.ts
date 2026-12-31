import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("dropping several object links at once links each one with a single log entry", async () => {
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
		objects: [] as { type: string; pk: string; title: string }[],
		log: [] as { text: string }[],
		createdAt: "2026-01-01",
		updatedAt: "2026-01-02",
	};
	const pumps: Record<string, string> = { north: "North pump", south: "South pump", east: "East pump" };
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			const path = url.pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/users/me") return Response.json({ id: "gardener", username: "gardener", displayName: "Gardener" });
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
			if (path === "/gotham/api/v1/rooms/garden") {
				if (request.method === "PUT") room = { ...room, ...(await request.json()), revision: room.revision + 1 };
				return Response.json(room);
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "Pump", displayName: "Pump", primaryKey: "id", titleProperty: "name", properties: {} }] });
			if (path.startsWith("/api/v2/ontologies/fossantir/objects/Pump/")) {
				const pk = decodeURIComponent(path.split("/").pop() ?? "");
				const name = pumps[pk];
				if (!name) return new Response("Not found", { status: 404 });
				return Response.json({ __apiName: "Pump", __primaryKey: pk, __title: name, name });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=garden`);
		await page.getByRole("button", { name: "Objects", exact: true }).click();
		const pane = page.locator("section.gx-wr-pane");
		await pane.waitFor();
		const drop = async (keys: string[]) => {
			const list = keys.map((pk) => `${new URL(page.url()).origin}/workspace/dossier?object=Pump/${pk}`).join("\r\n");
			await pane.evaluate((node, uris) => {
				const transfer = new DataTransfer();
				transfer.setData("text/uri-list", uris);
				node.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
			}, `# dropped objects\r\n${list}`);
		};
		await drop(["north", "south", "east"]);
		await page.locator(".gx-wr-object", { hasText: "East pump" }).waitFor();
		expect(await page.locator(".gx-wr-object").count()).toBe(3);
		await page.waitForFunction(() => document.querySelectorAll(".gx-wr-object").length === 3);
		for (let waited = 0; room.objects.length < 3 && waited < 10_000; waited += 100) await Bun.sleep(100);
		expect(room.objects.map((m) => m.pk)).toEqual(["north", "south", "east"]);
		expect(room.log.map((entry) => entry.text)).toEqual(["Linked North pump, South pump and East pump"]);
		await drop(["north", "south"]);
		await page.waitForTimeout(800);
		expect(room.objects.map((m) => m.pk)).toEqual(["north", "south", "east"]);
		expect(room.log.length).toBe(1);
		await drop(["west"]);
		await page.getByText("Could not link the dropped object. It may have been deleted or you may not have access.", { exact: true }).waitFor();
		await drop(["north", "west"]);
		await page.getByText("Could not link 1 of 2 dropped objects.", { exact: true }).waitFor();
	} finally {
		await browser.close();
		server.stop(true);
	}
});
