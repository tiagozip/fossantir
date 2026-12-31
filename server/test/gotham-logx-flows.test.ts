import { afterAll, beforeAll, expect, test } from "bun:test";
import playwright from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Awaited<ReturnType<typeof playwright.chromium.launch>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_r20_logx_flow_regression", {
		FOSSANTIR_PRODUCT: "gotham",
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "logx-browser-test",
	});
	cookie = (await login(server.origin, "admin", "logx-browser-test")).cookie.split("=")[1];
	browser = await playwright.chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
});

const open = async () => {
	const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
	await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie, url: server.origin }]);
	return page;
};

test("rapid stage clicks create one board and survive reload", async () => {
	const page = await open();
	try {
		let creates = 0;
		await page.route("**/gotham/api/v1/shipments", async (route) => {
			if (route.request().method() !== "POST") return route.continue();
			creates++;
			const response = await route.fetch();
			await new Promise((resolve) => setTimeout(resolve, 300));
			await route.fulfill({ response });
		});
		await page.goto(`${server.origin}/workspace/logx`);
		const card = page.locator('fieldset[aria-label="Ordered"] .gx-wb-card').first();
		await card.waitFor();
		const id = (await card.locator(".gx-wb-id").textContent())?.slice(1);
		await card.click();
		for (const name of ["Packed", "In transit", "Delivered"]) await page.getByRole("button", { name, exact: true }).click();
		await page.waitForFunction(() => location.search.includes("plan="));
		let stage: string | undefined;
		const deadline = Date.now() + 10000;
		while (stage !== "Delivered" && Date.now() < deadline) {
			const rid = new URL(page.url()).searchParams.get("plan");
			if (rid) {
				const response = await page.request.get(`${server.origin}/gotham/api/v1/shipments/${rid}`);
				stage = (await response.json()).stages[id]?.stage;
			}
			if (stage !== "Delivered") await Bun.sleep(100);
		}
		expect(stage).toBe("Delivered");
		expect(creates).toBe(1);
		const reloadedBoard = page.waitForResponse((response) => response.url().includes("/gotham/api/v1/shipments/") && response.request().method() === "GET");
		await page.reload();
		const response = await reloadedBoard;
		expect(response.status()).toBe(200);
		expect((await response.json()).stages[id]?.stage).toBe("Delivered");
		await page.locator(`fieldset[aria-label="Delivered"] .gx-wb-id:text-is("#${id}")`).waitFor();
		expect(await page.locator(`fieldset[aria-label="Delivered"] .gx-wb-id:text-is("#${id}")`).count()).toBe(1);
	} finally {
		await page.close();
	}
}, 240_000);

test("failed ontology load can be retried without reloading the page", async () => {
	const page = await open();
	try {
		let failing = true;
		await page.route("**/api/v2/ontologies/fossantir/objects/**", (route) => failing ? route.fulfill({ status: 503, body: "offline" }) : route.continue());
		await page.goto(`${server.origin}/workspace/logx`);
		await page.getByText("Could not load shipments").waitFor();
		failing = false;
		await page.getByRole("button", { name: "Try again" }).click();
		await page.locator(".gx-wb-card").first().waitFor();
		expect(await page.getByText("Could not load shipments").count()).toBe(0);
		expect(await page.locator(".gx-wb-card").count()).toBeGreaterThan(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("orders on a later ontology page appear on the board", async () => {
	const page = await open();
	try {
		let pages = 0;
		await page.route("**/api/v2/ontologies/fossantir/objects/orders**", async (route) => {
			pages++;
			const token = new URL(route.request().url()).searchParams.get("pageToken");
			return route.fulfill({ json: token
				? { data: [{ __apiName: "orders", __primaryKey: "later-page", product_id: 1, quantity: 1, ordered_at: "2026-01-01T00:00:00Z", status: "placed" }] }
				: { data: [], nextPageToken: "later" } });
		});
		await page.goto(`${server.origin}/workspace/logx`);
		await page.locator('.gx-wb-id:text-is("#later-page")').waitFor();
		expect(pages).toBe(2);
		expect(await page.locator('.gx-wb-id:text-is("#later-page")').count()).toBe(1);
	} finally {
		await page.close();
	}
}, 240_000);

test("moving a delivered order backward clears its old delivery timestamp", async () => {
	const page = await open();
	try {
		const response = await page.request.post(`${server.origin}/gotham/api/v1/shipments`, {
			headers: { origin: server.origin },
			data: { title: "Delivered board", stages: { "17": { stage: "Delivered", deliveredAt: "2026-01-01T00:00:00.000Z" } } },
		});
		const board = await response.json();
		await page.goto(`${server.origin}/workspace/logx?plan=${encodeURIComponent(board.id)}`);
		const card = page.locator('fieldset[aria-label="Delivered"] .gx-wb-id:text-is("#17")');
		await card.click();
		const write = page.waitForResponse((response) => response.url().endsWith(board.id) && response.request().method() === "PUT");
		await page.getByRole("button", { name: "Packed", exact: true }).click();
		const saved = await (await write).json();
		expect(saved.stages["17"]).toEqual({ stage: "Packed" });
		await page.reload();
		await page.locator('fieldset[aria-label="Packed"] .gx-wb-id:text-is("#17")').waitFor();
		expect(await page.locator('fieldset[aria-label="Packed"] .gx-wb-id:text-is("#17")').count()).toBe(1);
	} finally {
		await page.close();
	}
}, 240_000);

test("a failed stage save retains the change for retry", async () => {
	const page = await open();
	try {
		let fail = true;
		let releaseFirst = () => {};
		const firstWrite = new Promise<void>((resolve) => { releaseFirst = resolve; });
		await page.route("**/gotham/api/v1/shipments**", async (route) => {
			if (route.request().method() === "POST" && fail) {
				fail = false;
				await firstWrite;
				return route.fulfill({ status: 503, json: { error: "offline" } });
			}
			return route.continue();
		});
		await page.goto(`${server.origin}/workspace/logx`);
		const card = page.locator('fieldset[aria-label="Ordered"] .gx-wb-card').first();
		await card.click();
		const id = (await card.locator(".gx-wb-id").textContent())?.slice(1);
		await page.getByRole("button", { name: "Packed", exact: true }).click();
		await page.getByRole("status").getByText("Saving…").waitFor();
		releaseFirst();
		await page.getByText("Could not save").waitFor();
		await page.getByRole("button", { name: "Artifact actions" }).click();
		await page.getByRole("menuitem", { name: "Save", exact: true }).click();
		await page.waitForFunction(() => location.search.includes("plan="));
		let stage: string | undefined;
		const deadline = Date.now() + 10000;
		while (stage !== "Packed" && Date.now() < deadline) {
			const rid = new URL(page.url()).searchParams.get("plan");
			if (rid) stage = (await (await page.request.get(`${server.origin}/gotham/api/v1/shipments/${rid}`)).json()).stages[id]?.stage;
			if (stage !== "Packed") await Bun.sleep(100);
		}
		expect(stage).toBe("Packed");
	} finally {
		await page.close();
	}
}, 240_000);

test("Open selects a saved board and loads its shipment stages", async () => {
	const page = await open();
	try {
		const response = await page.request.post(`${server.origin}/gotham/api/v1/shipments`, {
			headers: { origin: server.origin },
			data: { title: "Delivery planning", stages: { "17": { stage: "Packed" } } },
		});
		expect(response.status()).toBe(200);
		const board = await response.json();
		await page.goto(`${server.origin}/workspace/logx`);
		await page.getByRole("button", { name: "Artifact actions" }).click();
		await page.getByRole("menuitem", { name: "Open…" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByPlaceholder("Search by name").fill("Delivery planning");
		await dialog.getByRole("menuitem", { name: /Delivery planning/ }).click();
		await page.waitForFunction((rid) => new URLSearchParams(location.search).get("plan") === rid, board.id);
		await page.locator('fieldset[aria-label="Packed"] .gx-wb-id:text-is("#17")').waitFor();
		expect(await page.locator('fieldset[aria-label="Packed"] .gx-wb-id:text-is("#17")').count()).toBe(1);
	} finally {
		await page.close();
	}
}, 240_000);

test("unknown saved stages fall back to the order source stage", async () => {
	const page = await open();
	try {
		const response = await page.request.post(`${server.origin}/gotham/api/v1/shipments`, {
			headers: { origin: server.origin },
			data: { title: "Legacy stages", stages: { "17": { stage: "Legacy custom stage" } } },
		});
		const board = await response.json();
		await page.goto(`${server.origin}/workspace/logx?plan=${encodeURIComponent(board.id)}`);
		await page.locator('fieldset[aria-label="Ordered"] .gx-wb-id:text-is("#17")').waitFor();
		expect(await page.locator('.gx-wb-id:text-is("#17")').count()).toBe(1);
	} finally {
		await page.close();
	}
}, 240_000);

test("Save to creates a board in the chosen folder", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/logx`);
		await page.getByRole("button", { name: "Artifact actions" }).click();
		await page.getByRole("menuitem", { name: "Save to…" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByText("Foundry", { exact: true }).waitFor();
		expect(await dialog.getByText("Foundry", { exact: true }).count()).toBeGreaterThan(0);
		await dialog.getByRole("button", { name: "Save here" }).click();
		await page.waitForFunction(() => location.search.includes("plan="));
		const rid = new URL(page.url()).searchParams.get("plan");
		const board = await (await page.request.get(`${server.origin}/gotham/api/v1/shipments/${rid}`)).json();
		expect(board.parentRid).toBe("ri.compass.main.folder.home");
	} finally {
		await page.close();
	}
}, 240_000);

test("Save to can choose a child folder before creating the board", async () => {
	const page = await open();
	try {
		const folder = await page.request.post(`${server.origin}/compass/api/folders`, {
			headers: { origin: server.origin },
			data: { name: "LogX test folder", parentId: "ri.compass.main.folder.home" },
		});
		expect(folder.ok()).toBe(true);
		const created = await folder.json();
		await page.goto(`${server.origin}/workspace/logx`);
		await page.getByRole("button", { name: "Artifact actions" }).click();
		await page.getByRole("menuitem", { name: "Save to…" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("menuitem", { name: /LogX test folder/ }).click();
		await dialog.getByRole("button", { name: "Save here" }).click();
		await page.waitForFunction(() => location.search.includes("plan="));
		const rid = new URL(page.url()).searchParams.get("plan");
		const board = await (await page.request.get(`${server.origin}/gotham/api/v1/shipments/${rid}`)).json();
		expect(board.parentRid).toBe(created.rid);
	} finally {
		await page.close();
	}
}, 240_000);

test("Move changes a saved board folder without changing its stages", async () => {
	const page = await open();
	try {
		const folder = await page.request.post(`${server.origin}/compass/api/folders`, {
			headers: { origin: server.origin },
			data: { name: "LogX move target", parentId: "ri.compass.main.folder.home" },
		});
		expect(folder.ok()).toBe(true);
		const target = await folder.json();
		const created = await page.request.post(`${server.origin}/gotham/api/v1/shipments`, {
			headers: { origin: server.origin },
			data: { title: "Move board", stages: { "17": { stage: "Packed" } } },
		});
		expect(created.ok()).toBe(true);
		const board = await created.json();
		await page.goto(`${server.origin}/workspace/logx?plan=${encodeURIComponent(board.id)}`);
		await page.locator('fieldset[aria-label="Packed"] .gx-wb-id:text-is("#17")').waitFor();
		await page.getByRole("button", { name: "Artifact actions" }).click();
		await page.getByRole("menuitem", { name: "Move…" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("menuitem", { name: /LogX move target/ }).click();
		await dialog.getByRole("button", { name: "Move here" }).click();
		await dialog.waitFor({ state: "hidden" });
		const moved = await (await page.request.get(`${server.origin}/gotham/api/v1/shipments/${board.id}`)).json();
		expect(moved.parentRid).toBe(target.rid);
		expect(moved.stages["17"].stage).toBe("Packed");
		expect(new URL(page.url()).searchParams.get("plan")).toBe(board.id);
	} finally {
		await page.close();
	}
}, 240_000);

test("a failed Move keeps the dialog open for retry", async () => {
	const page = await open();
	try {
		const folder = await page.request.post(`${server.origin}/compass/api/folders`, {
			headers: { origin: server.origin },
			data: { name: "LogX retry target", parentId: "ri.compass.main.folder.home" },
		});
		const target = await folder.json();
		const created = await page.request.post(`${server.origin}/gotham/api/v1/shipments`, {
			headers: { origin: server.origin },
			data: { title: "Retry move board", stages: {} },
		});
		const board = await created.json();
		let fail = true;
		await page.route("**/compass/api/resources/move", (route) => {
			if (!fail) return route.continue();
			fail = false;
			return route.fulfill({ status: 503, json: { error: "offline" } });
		});
		await page.goto(`${server.origin}/workspace/logx?plan=${encodeURIComponent(board.id)}`);
		await page.locator(".gx-wb-card").first().waitFor();
		await page.getByRole("button", { name: "Artifact actions" }).click();
		await page.getByRole("menuitem", { name: "Move…" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("menuitem", { name: /LogX retry target/ }).click();
		await dialog.getByRole("button", { name: "Move here" }).click();
		await dialog.getByText("Compass returned 503").waitFor();
		expect(await dialog.isVisible()).toBe(true);
		await dialog.getByRole("button", { name: "Move here" }).click();
		await dialog.waitFor({ state: "hidden" });
		const moved = await (await page.request.get(`${server.origin}/gotham/api/v1/shipments/${board.id}`)).json();
		expect(moved.parentRid).toBe(target.rid);
	} finally {
		await page.close();
	}
}, 240_000);

test("late save completion from another board does not replace the open board", async () => {
	const page = await open();
	try {
		const first = await page.request.post(`${server.origin}/gotham/api/v1/shipments`, {
			headers: { origin: server.origin },
			data: { title: "First board", stages: {} },
		});
		const second = await page.request.post(`${server.origin}/gotham/api/v1/shipments`, {
			headers: { origin: server.origin },
			data: { title: "Second board", stages: {} },
		});
		const boardA = await first.json();
		const boardB = await second.json();
		let releaseA = () => {};
		let startedA = () => {};
		const delayedA = new Promise<void>((resolve) => { releaseA = resolve; });
		const savingA = new Promise<void>((resolve) => { startedA = resolve; });
		await page.route(`**/gotham/api/v1/shipments/${boardA.id}`, async (route) => {
			if (route.request().method() === "PUT") {
				startedA();
				await delayedA;
			}
			return route.continue();
		});
		await page.goto(`${server.origin}/workspace/logx?plan=${encodeURIComponent(boardA.id)}`);
		await page.locator('fieldset[aria-label="Ordered"] .gx-wb-card').first().click();
		await page.getByRole("button", { name: "Packed", exact: true }).click();
		await savingA;
		await page.getByRole("button", { name: "Artifact actions" }).click();
		await page.getByRole("menuitem", { name: "Open…" }).click();
		const openDialog = page.getByRole("dialog");
		await openDialog.getByPlaceholder("Search by name").fill("Second board");
		await openDialog.getByRole("menuitem", { name: /Second board/ }).click();
		await page.waitForFunction((rid) => new URLSearchParams(location.search).get("plan") === rid, boardB.id);
		await page.locator('fieldset[aria-label="Ordered"] .gx-wb-card').first().click();
		await page.getByRole("button", { name: "Delivered", exact: true }).click();
		await page.waitForFunction(async (rid) => {
			const board = await (await fetch(`/gotham/api/v1/shipments/${rid}`)).json();
			return board.stages["17"]?.stage === "Delivered";
		}, boardB.id);
		releaseA();
		await page.waitForTimeout(300);
		expect(new URL(page.url()).searchParams.get("plan")).toBe(boardB.id);
		expect(await page.locator('fieldset[aria-label="Delivered"] .gx-wb-id:text-is("#17")').count()).toBe(1);
	} finally {
		await page.close();
	}
}, 240_000);

test("late board Open response cannot replace the newer selection", async () => {
	const page = await open();
	let releaseA = () => {};
	try {
		const first = await page.request.post(`${server.origin}/gotham/api/v1/shipments`, {
			headers: { origin: server.origin },
			data: { title: "Slow board", stages: { "17": { stage: "Packed" } } },
		});
		const second = await page.request.post(`${server.origin}/gotham/api/v1/shipments`, {
			headers: { origin: server.origin },
			data: { title: "Fast board", stages: { "17": { stage: "Delivered" } } },
		});
		const boardA = await first.json();
		const boardB = await second.json();
		let startedA = () => {};
		const delayedA = new Promise<void>((resolve) => { releaseA = resolve; });
		const loadingA = new Promise<void>((resolve) => { startedA = resolve; });
		await page.route(`**/gotham/api/v1/shipments/${boardA.id}`, async (route) => {
			if (route.request().method() === "GET") {
				startedA();
				await delayedA;
			}
			return route.continue();
		});
		await page.goto(`${server.origin}/workspace/logx`);
		await page.getByRole("button", { name: "Artifact actions" }).click();
		await page.getByRole("menuitem", { name: "Open…" }).click();
		await page.getByRole("dialog").getByPlaceholder("Search by name").fill("Slow board");
		await page.getByRole("dialog").getByRole("menuitem", { name: /Slow board/ }).click();
		await loadingA;
		await page.getByRole("button", { name: "Artifact actions" }).click();
		await page.getByRole("menuitem", { name: "Open…" }).click();
		await page.getByRole("dialog").getByPlaceholder("Search by name").fill("Fast board");
		await page.getByRole("dialog").getByRole("menuitem", { name: /Fast board/ }).click();
		await page.locator('fieldset[aria-label="Delivered"] .gx-wb-id:text-is("#17")').waitFor();
		releaseA();
		await page.waitForTimeout(500);
		expect(new URL(page.url()).searchParams.get("plan")).toBe(boardB.id);
		expect(await page.locator('fieldset[aria-label="Delivered"] .gx-wb-id:text-is("#17")').count()).toBe(1);
	} finally {
		releaseA();
		await page.close();
	}
}, 240_000);

test("a filtered-out order loses its detail controls and returns when cleared", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/logx`);
		await page.locator(".gx-wb-card").first().click();
		const title = await page.locator(".gx-lx-detail-title").innerText();
		await page.getByRole("textbox", { name: "Search shipments" }).fill("no-matching-order-xyz");
		expect(await page.locator(".gx-wb-card").count()).toBe(0);
		expect(await page.locator(".gx-lx-detail").count()).toBe(0);
		await page.getByRole("button", { name: "Clear filters" }).click();
		expect(await page.locator(".gx-lx-detail-title").innerText()).toBe(title);
	} finally {
		await page.close();
	}
}, 240_000);

test("pending deep-link load cannot create an unrelated board", async () => {
	const page = await open();
	try {
		let writes = 0;
		await page.route("**/gotham/api/v1/shipments**", async (route) => {
			if (route.request().method() !== "GET") writes++;
			if (route.request().url().endsWith("/pending-board")) return route.fulfill({ status: 404, json: { error: "missing" } });
			return route.continue();
		});
		await page.goto(`${server.origin}/workspace/logx?plan=pending-board`);
		await page.locator('fieldset[aria-label="Ordered"] .gx-wb-card').first().click();
		await page.getByRole("button", { name: "Packed", exact: true }).click();
		await page.getByText("Open the linked board before saving changes").waitFor();
		expect(writes).toBe(0);
		expect(new URL(page.url()).searchParams.get("plan")).toBe("pending-board");
	} finally {
		await page.close();
	}
}, 240_000);

test("an order with an invalid timestamp does not crash cards or details", async () => {
	const page = await open();
	try {
		await page.route("**/api/v2/ontologies/fossantir/objects/orders**", async (route) => {
			const response = await route.fetch();
			const body = await response.json();
			body.data.unshift({ __apiName: "orders", __primaryKey: "bad-date", product_id: 1, quantity: 3, ordered_at: "not-a-date", status: "placed" });
			await route.fulfill({ response, json: body });
		});
		await page.goto(`${server.origin}/workspace/logx`);
		const card = page.locator('.gx-wb-card:has(.gx-wb-id:text-is("#bad-date"))');
		await card.click();
		expect(await card.innerText()).toContain("due Unknown");
		expect(await page.locator(".gx-lx-detail").innerText()).toContain("Due\nUnknown");
	} finally {
		await page.close();
	}
}, 240_000);

test("dragging a card to another column persists the stage", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/logx`);
		const card = page.locator('fieldset[aria-label="Ordered"] .gx-wb-card').first();
		const id = (await card.locator(".gx-wb-id").textContent())?.slice(1);
		await card.dragTo(page.locator('fieldset[aria-label="Packed"] .gx-wb-col-head'));
		await page.locator(`fieldset[aria-label="Packed"] .gx-wb-id:text-is("#${id}")`).waitFor();
		await page.waitForFunction(() => location.search.includes("plan="));
		const rid = new URL(page.url()).searchParams.get("plan");
		const board = await (await page.request.get(`${server.origin}/gotham/api/v1/shipments/${rid}`)).json();
		expect(board.stages[id].stage).toBe("Packed");
	} finally {
		await page.close();
	}
}, 240_000);

test("low stock filters every view and clear restores results", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/logx`);
		await page.locator(".gx-wb-card").first().waitFor();
		await page.waitForLoadState("networkidle");
		const boardBefore = await page.locator(".gx-wb-card").count();
		await page.getByRole("button", { name: "Low stock" }).click();
		await page.waitForFunction((before) => document.querySelectorAll(".gx-wb-card").length < before, boardBefore);
		const boardAfter = await page.locator(".gx-wb-card").count();
		expect(boardAfter).toBeLessThan(boardBefore);
		await page.getByRole("button", { name: "Stock levels" }).click();
		const filteredRows = await page.locator(".gx-lx-table tbody tr").count();
		expect(filteredRows).toBeGreaterThan(0);
		await page.getByRole("button", { name: "Clear filters" }).click();
		expect(await page.locator(".gx-lx-table tbody tr").count()).toBeGreaterThan(filteredRows);
	} finally {
		await page.close();
	}
}, 240_000);

test("invalid store coordinates do not break map navigation", async () => {
	const page = await open();
	try {
		await page.route("**/api/v2/ontologies/fossantir/objects/stores**", async (route) => {
			const response = await route.fetch();
			const body = await response.json();
			body.data.unshift({ __apiName: "stores", __primaryKey: "invalid-map-store", city: "Invalid map store", lat: "Infinity", lon: 181 });
			await route.fulfill({ response, json: body });
		});
		await page.goto(`${server.origin}/workspace/logx`);
		await page.getByRole("button", { name: "Stock levels" }).click();
		const row = page.locator('.gx-lx-table tbody tr:has-text("Invalid map store")').first();
		await row.click();
		await page.locator(".gx-lx-map").waitFor();
		expect(await page.locator(".gx-lx-store text").allTextContents()).not.toContain("Invalid map store");
		expect(await page.locator(".gx-lx-store-row-active").count()).toBe(1);
	} finally {
		await page.close();
	}
}, 240_000);

test("map zoom and reset controls reproject store markers", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/logx`);
		await page.getByRole("button", { name: "Map view" }).click();
		await page.locator(".gx-lx-map").waitFor();
		const marker = page.locator(".gx-lx-store").first();
		await marker.waitFor({ state: "attached" });
		const position = () => marker.evaluate((element) => {
			const transform = (element as SVGGElement).transform.baseVal.getItem(0).matrix;
			return [transform.e, transform.f];
		});
		const initial = await position();
		const waitForPosition = (matches: (distance: number) => boolean) => async () => {
			const deadline = Date.now() + 5000;
			do {
				const [x, y] = await position();
				if (matches(Math.hypot(x - initial[0], y - initial[1]))) return true;
				await Bun.sleep(50);
			} while (Date.now() < deadline);
			return false;
		};
		const moved = waitForPosition((distance) => distance > 30);
		const reset = waitForPosition((distance) => distance < 1);
		await page.getByRole("button", { name: "Zoom in" }).click();
		expect(await moved()).toBe(true);
		await page.getByRole("button", { name: "Reset view" }).click();
		expect(await reset()).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("Open dossier preserves a reserved-character order key", async () => {
	const page = await open();
	try {
		await page.route("**/api/v2/ontologies/fossantir/objects/orders**", async (route) => {
			const response = await route.fetch();
			const body = await response.json();
			body.data.unshift({ __apiName: "orders", __primaryKey: "a&b+#é", product_id: 1, quantity: 1, ordered_at: "2026-01-01T00:00:00Z", status: "placed" });
			await route.fulfill({ response, json: body });
		});
		await page.goto(`${server.origin}/workspace/logx`);
		await page.locator('.gx-wb-card:has(.gx-wb-id:text-is("#a&b+#é"))').click();
		await page.getByRole("button", { name: "Open dossier" }).click();
		expect(new URL(page.url()).searchParams.get("object")).toBe("orders/a&b+#é");
	} finally {
		await page.close();
	}
}, 240_000);

test("keyboard stage change persists after reloading the board", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/logx`);
		const card = page.locator('fieldset[aria-label="Ordered"] .gx-wb-card').first();
		await card.waitFor();
		const id = (await card.locator(".gx-wb-id").textContent())?.slice(1);
		expect(id).toBeTruthy();
		await card.focus();
		await page.keyboard.press("Enter");
		const packed = page.getByRole("button", { name: "Packed", exact: true });
		await packed.waitFor();
		await packed.focus();
		const savedBoard = page.waitForResponse((response) => response.url().endsWith("/gotham/api/v1/shipments") && response.request().method() === "POST");
		await page.keyboard.press("Enter");
		await page.locator(`fieldset[aria-label="Packed"] .gx-wb-id:text-is("#${id}")`).waitFor();
		await page.waitForFunction(() => location.search.includes("plan="));
		const response = await savedBoard;
		expect(response.ok()).toBe(true);
		expect((await response.json()).stages[id as string]?.stage).toBe("Packed");
		await page.reload();
		await page.locator(`fieldset[aria-label="Packed"] .gx-wb-id:text-is("#${id}")`).waitFor();
	} finally {
		await page.close();
	}
}, 240_000);

test("Add to graph carries the selected order into Graph", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/logx`);
		const card = page.locator('fieldset[aria-label="Ordered"] .gx-wb-card').first();
		await card.waitFor();
		const id = (await card.locator(".gx-wb-id").textContent())?.slice(1);
		expect(id).toBeTruthy();
		await card.click();
		await page.getByRole("button", { name: "Add to graph" }).click();
		await page.waitForURL("**/workspace/graph");
		await page.locator(`.gg-node[data-node="orders:${id}"]`).waitFor();
		expect(await page.evaluate(() => localStorage.getItem("gotham.workspace"))).toBeNull();
	} finally {
		await page.close();
	}
}, 240_000);

test.each(["Enter", "Space"])("stock rows support %s navigation to a store map", async (key) => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/logx`);
		await page.getByRole("button", { name: "Stock levels" }).click();
		await page.locator(".gx-lx-table tbody tr").first().focus();
		await page.keyboard.press(key);
		await page.locator(".gx-lx-map").waitFor();
		expect(await page.locator(".gx-lx-store-row-active").count()).toBe(1);
	} finally {
		await page.close();
	}
}, 240_000);
