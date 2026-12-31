import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("the objects drop hint survives dragging over rows inside the pane", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	const room = {
		id: "garden",
		title: "Garden",
		status: "active",
		tasks: [],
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
			if (path === "/gotham/api/v1/rooms/garden") return Response.json(room);
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=garden`);
		await page.getByRole("button", { name: "Objects", exact: true }).click();
		const pane = page.getByRole("region", { name: "Linked objects" });
		await pane.waitFor();
		const states = await pane.evaluate(async (region) => {
			const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
			const fire = (node: Element, type: string, relatedTarget: Element | null) => {
				const transfer = new DataTransfer();
				transfer.setData("text/uri-list", `${location.origin}/workspace/dossier?object=Supplier/south`);
				node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer, relatedTarget }));
			};
			const row = region.querySelector(".gx-wr-object");
			if (!row) throw new Error("Missing object row");
			fire(region, "dragover", null);
			await settle();
			const entered = region.classList.contains("gx-wr-drop");
			fire(row, "dragleave", row.firstElementChild);
			await settle();
			const overRow = region.classList.contains("gx-wr-drop");
			fire(region, "dragleave", document.body);
			await settle();
			const left = region.classList.contains("gx-wr-drop");
			return { entered, overRow, left };
		});
		expect(states).toEqual({ entered: true, overRow: true, left: false });
	} finally {
		await browser.close();
		server.stop(true);
	}
});
