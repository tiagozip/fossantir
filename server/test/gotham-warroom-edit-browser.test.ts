import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("cancelled task rename permits another edit and room actions confirms deletion", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/warroom-flows.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing War Room assets");
	let room = { id: "garden", title: "Garden", status: "active", tasks: [{ id: "t1", text: "Check seeds", owner: "", done: false }], members: [], objects: [], log: [], createdAt: "2026-01-01", updatedAt: "2026-01-02" };
	let removed = false;
	const mutations: string[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/users/me") return Response.json({ id: "gardener", username: "gardener", displayName: "Gardener" });
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: removed ? [] : [room] });
			if (path === "/gotham/api/v1/rooms/garden") {
				if (request.method === "PUT") {
					room = { ...room, ...await request.json() };
					mutations.push("PUT");
				}
				if (request.method === "DELETE") {
					removed = true;
					mutations.push("DELETE");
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
		await page.getByText("Check seeds", { exact: true }).dblclick();
		const input = page.getByLabel("Rename Check seeds");
		await input.fill("Cancelled");
		await input.press("Escape");
		await page.getByText("Check seeds", { exact: true }).dblclick();
		await input.fill("Check soil");
		await input.dblclick();
		expect(await input.inputValue()).toBe("Check soil");
		expect(await page.locator("tr", { has: input }).getAttribute("draggable")).toBe("false");
		const saved = page.waitForResponse((response) => response.request().method() === "PUT");
		await input.press("Enter");
		await saved;
		expect(room.tasks[0].text).toBe("Check soil");
		expect(room.log.some((entry: { text: string }) => entry.text.includes("Cancelled"))).toBe(false);
		expect(room.log.filter((entry: { text: string }) => entry.text === "Renamed task Check seeds to Check soil")).toHaveLength(1);
		await page.getByText("Check soil", { exact: true }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Complete", exact: true }).waitFor();
		await page.keyboard.press("Delete");
		await page.keyboard.press("x");
		expect(await page.getByText("Check soil", { exact: true }).count()).toBe(1);
		expect(await page.getByRole("button", { name: "Complete Check soil" }).count()).toBe(1);
		await page.getByRole("menuitem", { name: "Complete", exact: true }).focus();
		await page.keyboard.press("Delete");
		expect(await page.getByText("Check soil", { exact: true }).count()).toBe(1);
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Complete", exact: true }).waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Owner Unassigned" }).click();
		await page.getByPlaceholder("Assign to").waitFor();
		await page.getByRole("button", { name: "Owner Unassigned" }).focus();
		await page.keyboard.press("x");
		expect(await page.getByRole("button", { name: "Complete Check soil" }).count()).toBe(1);
		await page.locator(".bp6-overlay-open .bp6-popover-content").waitFor();
		await page.getByPlaceholder("Assign to").press("Escape");
		await page.getByPlaceholder("Assign to").waitFor({ state: "hidden" });
		await page.locator(".bp6-overlay-open").waitFor({ state: "hidden" });
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.keyboard.press("x");
		await page.getByRole("button", { name: "Reopen Check soil" }).waitFor();
		await page.getByRole("button", { name: "Objects", exact: true }).click();
		const externalPrevented = await page.getByRole("region", { name: "Linked objects" }).evaluate((pane) => {
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", "https://example.com/unrelated");
			const event = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer });
			pane.dispatchEvent(event);
			return event.defaultPrevented;
		});
		expect(externalPrevented).toBe(true);
		expect(room.objects).toEqual([]);
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Delete room" }).click();
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(removed).toBe(false);
		const dropSupplier = (pk: string) => page.getByRole("region", { name: "Linked objects" }).evaluate((pane, key) => {
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", `${location.origin}/workspace/dossier?object=Supplier/${key}`);
			pane.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
		}, pk);
		const supplierGate = Promise.withResolvers<void>();
		await page.route("**/objects/Supplier/seeds", async (route) => {
			await supplierGate.promise;
			await route.fulfill({ json: { __apiName: "Supplier", __primaryKey: "seeds", name: "Seed supplier" } });
		});
		await dropSupplier("seeds");
		await page.getByRole("button", { name: "Log", exact: true }).click();
		const update = page.getByRole("textbox", { name: "Log an update" });
		await update.fill("Checked inventory");
		const logged = page.waitForResponse((response) => response.request().method() === "PUT" && response.request().postData()?.includes("Checked inventory") === true);
		await update.press("Enter");
		await logged;
		await page.getByRole("button", { name: "Objects", exact: true }).click();
		const linked = page.waitForResponse((response) => response.request().method() === "PUT" && response.request().postData()?.includes('"pk":"seeds"') === true);
		supplierGate.resolve();
		await linked;
		expect(room.log.some((entry: { text: string }) => entry.text === "Checked inventory")).toBe(true);
		const objectGate = Promise.withResolvers<void>();
		await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/late", async (route) => {
			await objectGate.promise;
			await route.fulfill({ json: { __apiName: "Supplier", __primaryKey: "late", name: "Late supplier" } });
		});
		const objectRequest = page.waitForRequest((request) => request.url().endsWith("/objects/Supplier/late"));
		await dropSupplier("late");
		await objectRequest;
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Delete room" }).click();
		await page.getByRole("button", { name: "Delete room", exact: true }).click();
		await page.getByText("No room open", { exact: true }).waitFor();
		expect(removed).toBe(true);
		const objectResponse = page.waitForResponse((response) => response.url().endsWith("/objects/Supplier/late"));
		objectGate.resolve();
		await objectResponse;
		await page.waitForTimeout(700);
		expect(mutations).toEqual(["PUT", "PUT", "PUT", "PUT", "DELETE"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
