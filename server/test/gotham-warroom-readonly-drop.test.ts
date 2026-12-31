import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a public room does not offer linking objects on drop", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const js = built.outputs.find((output) => output.path.endsWith(".js"));
	const css = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!js || !css) throw new Error("Missing War Room assets");
	const room = { id: "public-room", title: "Public room", status: "active", tasks: [], members: [], objects: [], log: [], createdAt: "2026-01-01", updatedAt: "2026-01-02" };
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/fixture.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/users/me") return Response.json({ id: "me", username: "me", displayName: "Me" });
		if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
		if (path === "/gotham/api/v1/rooms/public-room") return Response.json(room);
		if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root" data-public-token="sample"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=public-room`);
		await page.getByRole("button", { name: "Objects", exact: true }).click();
		const result = await page.locator('[aria-label="Linked objects"]').evaluate((pane) => {
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", `${location.origin}/workspace/dossier?object=Supplier/north`);
			const event = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer });
			pane.dispatchEvent(event);
			return { accepted: event.defaultPrevented, highlighted: pane.classList.contains("gx-wr-drop") };
		});
		await page.waitForTimeout(100);
		expect(result.accepted).toBe(false);
		expect(await page.locator('[aria-label="Linked objects"]').evaluate((pane) => pane.classList.contains("gx-wr-drop"))).toBe(false);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
