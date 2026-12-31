import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("copying an object link or log text reports success and failure", async () => {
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
		log: [{ id: "l1", at: "2026-01-02T10:00:00.000Z", author: "gardener", text: "Checked inventory" }],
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
		const rejections: string[] = [];
		page.on("pageerror", (error) => rejections.push(String(error)));
		await page.addInitScript(() => {
			const store: string[] = [];
			Object.defineProperty(navigator, "clipboard", {
				configurable: true,
				value: {
					writeText: (text: string) => {
						if (text.includes("blocked")) return Promise.reject(new Error("denied"));
						store.push(text);
						return Promise.resolve();
					},
				},
			});
			Object.defineProperty(window, "copied", { get: () => store });
		});
		await page.goto(`http://localhost:${server.port}/workspace/operation?room=garden`);
		await page.getByRole("button", { name: "Objects", exact: true }).click();
		await page.getByRole("button", { name: "Open North supplier" }).click();
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		await page.getByText("Object link copied.", { exact: true }).waitFor();
		expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([`${new URL(page.url()).origin}/workspace/dossier?object=Supplier/north`]);
		await page.getByRole("button", { name: "Log", exact: true }).click();
		await page.getByText("Checked inventory", { exact: true }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy text" }).click();
		await page.getByText("Update text copied.", { exact: true }).waitFor();
		expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toHaveLength(2);
		await page.evaluate(() => {
			(navigator.clipboard as unknown as { writeText: (t: string) => Promise<void> }).writeText = () => Promise.reject(new Error("denied"));
		});
		await page.getByText("Checked inventory", { exact: true }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy text" }).click();
		await page.getByText("Could not copy the update text.", { exact: true }).waitFor();
		expect(rejections).toEqual([]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
