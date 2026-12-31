import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Page } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
let roomId = "";
let otherId = "";

const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, headers: { cookie, "content-type": "application/json", origin: server.origin, ...(init.headers ?? {}) } });

const readRoom = async (id = roomId) => (await call(`/gotham/api/v1/rooms/${id}`).then((r) => r.json())) as { title: string; tasks: { id: string; text: string; done: boolean; owner: string }[]; objects: { type: string; pk: string; title: string }[]; log: { text: string }[] };

const until = async <T>(read: () => Promise<T>, want: T) => {
	const end = Date.now() + 10000;
	let got = await read();
	while (JSON.stringify(got) !== JSON.stringify(want) && Date.now() < end) {
		await Bun.sleep(100);
		got = await read();
	}
	expect(got).toEqual(want);
};

beforeAll(async () => {
	server = await startServer("fossantir_test_warroom_flows", { FOSSANTIR_ADMIN_USERNAME: "root", FOSSANTIR_ADMIN_PASSWORD: "root password 1", FOSSANTIR_PRODUCT: "gotham" });
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
	const tasks = ["Alpha", "Bravo", "Charlie"].map((text, i) => ({ id: `t${i}`, text, owner: "", done: false }));
	const room = await call("/gotham/api/v1/rooms", { method: "POST", body: JSON.stringify({ title: "Harbor incident", status: "active", objects: [{ type: "Supplier", pk: "north", title: "North supplier" }], tasks, members: [], log: [] }) }).then((r) => r.json());
	roomId = room.id;
	const other = await call("/gotham/api/v1/rooms", { method: "POST", body: JSON.stringify({ title: "Second room", status: "monitoring", objects: [], tasks: [], members: [], log: [] }) }).then((r) => r.json());
	otherId = other.id;
}, 600000);

afterAll(async () => {
	await server?.stop();
});

const open = async (page: Page, view: string, id = roomId) => {
	await page.context().addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
	await page.goto(`${server.origin}/workspace/operation?room=${id}`, { waitUntil: "networkidle" });
	await page.getByRole("button", { name: view, exact: true }).click();
};

const names = (page: Page) => page.locator(".gx-wr-table .gx-wr-task-text").allInnerTexts();

test("task keyboard: arrows pick, x completes, F2 renames, alt+arrow moves, Delete removes", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await open(page, "Tasks");
		await page.locator(".gx-wr-table tbody tr").first().waitFor();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowDown");
		await until(() => page.locator("tr.gx-wr-picked .gx-wr-task-text").innerText(), "Bravo");
		await page.keyboard.press("x");
		await until(async () => (await readRoom()).tasks.find((t) => t.text === "Bravo")?.done, true);
		await page.keyboard.press("F2");
		const input = page.getByLabel("Rename Bravo");
		await input.fill("Bravo two");
		await input.press("Enter");
		await until(async () => (await readRoom()).tasks.map((t) => t.text), ["Alpha", "Bravo two", "Charlie"]);
		await page.keyboard.press("Alt+ArrowUp");
		await until(async () => (await readRoom()).tasks.map((t) => t.text), ["Bravo two", "Alpha", "Charlie"]);
		await page.keyboard.press("Delete");
		await until(async () => (await readRoom()).tasks.map((t) => t.text), ["Alpha", "Charlie"]);
		await until(() => page.locator("tr.gx-wr-picked .gx-wr-task-text").innerText(), "Alpha");
		expect((await readRoom()).log.map((l) => l.text)).toContain("Deleted task Bravo two");
	} finally {
		await browser.close();
	}
}, 240_000);

test("escape cancels an inline rename and double-click starts one", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await open(page, "Tasks");
		await page.locator(".gx-wr-task-text", { hasText: "Charlie" }).dblclick();
		const input = page.getByLabel("Rename Charlie");
		await input.fill("Nope");
		await input.press("Escape");
		await page.locator(".gx-wr-task-text", { hasText: "Charlie" }).waitFor();
		expect(await names(page)).toEqual(["Alpha", "Charlie"]);
		expect((await readRoom()).tasks.map((t) => t.text)).toEqual(["Alpha", "Charlie"]);
		await page.locator(".gx-wr-task-text", { hasText: "Charlie" }).dblclick();
		const next = page.getByLabel("Rename Charlie");
		await next.fill("Charlie saved");
		await next.press("Enter");
		await until(async () => (await readRoom()).tasks.map((t) => t.text), ["Alpha", "Charlie saved"]);
		expect((await readRoom()).log.some((entry) => entry.text.includes("Nope"))).toBe(false);
	} finally {
		await browser.close();
	}
}, 240_000);

test("task context menu completes, assigns to me and deletes", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await open(page, "Tasks");
		const me = (await call("/gotham/api/users/me").then((r) => r.json())) as { id: string };
		await page.locator(".gx-wr-task-text", { hasText: "Alpha" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Assign to me$/ }).click();
		await until(async () => (await readRoom()).tasks.find((t) => t.text === "Alpha")?.owner, me.id);
		await page.locator(".gx-wr-task-text", { hasText: "Charlie" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Complete$/ }).click();
		await until(async () => (await readRoom()).tasks.find((t) => t.text === "Charlie saved")?.done, true);
		await page.locator(".gx-wr-task-text", { hasText: "Charlie" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Delete task$/ }).click();
		await until(async () => (await readRoom()).tasks.map((t) => t.text), ["Alpha"]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("dragging a task row onto another reorders and saves", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await call(`/gotham/api/v1/rooms/${roomId}`, { method: "PUT", body: JSON.stringify({ title: "Harbor incident", status: "active", objects: [{ type: "Supplier", pk: "north", title: "North supplier" }], tasks: ["One", "Two", "Three"].map((text, i) => ({ id: `d${i}`, text, owner: "", done: false })), members: [], log: [] }) });
		await open(page, "Tasks");
		await page.locator(".gx-wr-table tbody tr").nth(2).waitFor();
		await page.locator(".gx-wr-table tbody tr").nth(2).dragTo(page.locator(".gx-wr-table tbody tr").nth(0));
		await until(async () => (await readRoom()).tasks.map((t) => t.text), ["Three", "One", "Two"]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("switching rooms discards pending task and log drafts", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		const source = await call("/gotham/api/v1/rooms", { method: "POST", body: JSON.stringify({ title: "Draft source", status: "active", objects: [], tasks: [], members: [], log: [] }) }).then((r) => r.json());
		const target = await call("/gotham/api/v1/rooms", { method: "POST", body: JSON.stringify({ title: "Draft target", status: "active", objects: [], tasks: [], members: [], log: [] }) }).then((r) => r.json());
		await open(page, "Tasks", source.id);
		await page.getByRole("textbox", { name: "Add a task" }).fill("Source only");
		await page.locator(".gx-wr-facet", { hasText: "Draft target" }).click();
		await page.getByRole("textbox", { name: "Add a task" }).waitFor();
		expect(await page.getByRole("textbox", { name: "Add a task" }).inputValue()).toBe("");
		await page.getByRole("button", { name: "Log", exact: true }).click();
		await page.getByRole("textbox", { name: "Log an update" }).fill("Target only");
		await page.locator(".gx-wr-facet", { hasText: "Draft source" }).click();
		expect(await page.getByRole("textbox", { name: "Log an update" }).inputValue()).toBe("");
		expect((await readRoom(source.id)).log).toEqual([]);
		expect((await readRoom(target.id)).tasks).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("room actions asks before deleting the active room", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		const disposable = await call("/gotham/api/v1/rooms", { method: "POST", body: JSON.stringify({ title: "Disposable room", status: "active", objects: [], tasks: [], members: [], log: [] }) }).then((r) => r.json());
		await open(page, "Tasks", disposable.id);
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Delete room" }).click();
		await page.getByRole("button", { name: "Cancel" }).click();
		expect((await call(`/gotham/api/v1/rooms/${disposable.id}`)).status).toBe(200);
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Delete room" }).click();
		await page.getByRole("button", { name: "Delete room" }).click();
		await until(async () => (await call(`/gotham/api/v1/rooms/${disposable.id}`)).status, 404);
	} finally {
		await browser.close();
	}
}, 240_000);

test("right-clicking a room facet renames it and deleting asks first", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await open(page, "Tasks");
		await page.getByLabel("Add a task").fill("Unsent draft");
		await page.locator(".gx-wr-facet", { hasText: "Second room" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Rename room$/ }).click();
		const input = page.getByLabel("Room title");
		await input.fill("Second room renamed");
		await input.press("Enter");
		await until(async () => (await readRoom(otherId)).title, "Second room renamed");
		await until(async () => (await readRoom(otherId)).log.some((l) => l.text === "Renamed room to Second room renamed"), true);
		expect(new URL(page.url()).searchParams.get("room")).toBe(roomId);
		expect(await page.getByLabel("Add a task").inputValue()).toBe("Unsent draft");
		expect((await readRoom()).title).toBe("Harbor incident");
		await page.locator(".gx-wr-facet", { hasText: "Second room renamed" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Delete room$/ }).click();
		await page.getByRole("button", { name: "Cancel" }).click();
		expect((await call(`/gotham/api/v1/rooms/${otherId}`)).status).toBe(200);
		await page.locator(".gx-wr-facet", { hasText: "Second room renamed" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Delete room$/ }).click();
		await page.getByRole("button", { name: "Delete room" }).click();
		await until(async () => (await call(`/gotham/api/v1/rooms/${otherId}`)).status, 404);
		await until(() => page.locator(".gx-wr-facet", { hasText: "Second room renamed" }).count(), 0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("dropping a dossier object link on the objects pane links the object, and the row menu adds a task", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("**/api/v2/ontologies/fossantir/objects/Supplier/south", (route) => route.fulfill({ json: { __apiName: "Supplier", __primaryKey: "south", name: "South supplier" } }));
		await open(page, "Objects");
		await page.locator(".gx-wr-object").first().waitFor();
		const data = await page.evaluateHandle((href) => {
			const t = new DataTransfer();
			t.setData("text/uri-list", href);
			return t;
		}, `${server.origin}/workspace/dossier?object=Supplier/south`);
		await page.dispatchEvent(".gx-wr-pane", "dragover", { dataTransfer: data });
		await page.dispatchEvent(".gx-wr-pane", "drop", { dataTransfer: data });
		await until(async () => (await readRoom()).objects.map((o) => `${o.type}/${o.pk}`), ["Supplier/north", "Supplier/south"]);
		await page.locator(".gx-wr-object", { hasText: "north" }).first().click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Add as a task$/ }).click();
		await until(async () => (await readRoom()).tasks.map((t) => t.text).includes("North supplier"), true);
		await page.locator(".gx-wr-object", { hasText: "North supplier" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Unlink$/ }).click();
		await until(async () => (await readRoom()).objects.map((o) => o.pk), ["south"]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("clicking a task owner slice filters the task table and the chip clears it", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		const me = (await call("/gotham/api/users/me").then((r) => r.json())) as { id: string; displayName: string };
		const room = await call("/gotham/api/v1/rooms", { method: "POST", body: JSON.stringify({ title: "Slice room", status: "active", objects: [], tasks: [{ id: "m1", text: "Mine one", owner: me.id, done: false }, { id: "u1", text: "Nobody", owner: "", done: false }, { id: "m2", text: "Mine two", owner: me.id, done: false }], members: [], log: [] }) }).then((r) => r.json());
		await open(page, "Charts", room.id);
		await page.locator(".gx-wr-slice", { hasText: me.displayName }).click();
		await page.locator(".gx-wr-table tbody tr").first().waitFor();
		expect(await names(page)).toEqual(["Mine one", "Mine two"]);
		await page.getByText("Mine two", { exact: true }).click();
		await page.keyboard.press("Alt+ArrowUp");
		await until(() => names(page), ["Mine two", "Mine one"]);
		await until(async () => (await readRoom(room.id)).tasks.map((t) => t.text), ["Mine two", "Mine one", "Nobody"]);
		await page.getByText("Mine two", { exact: true }).click({ button: "right" });
		expect(await page.getByRole("menuitem", { name: "Move up" }).getAttribute("aria-disabled")).toBe("true");
		await page.locator(".bp6-context-menu-backdrop.bp6-popover-enter-done").waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Move up" }).waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Clear owner filter" }).click();
		await until(() => names(page), ["Mine two", "Mine one", "Nobody"]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("number keys switch views and the log entry menu deletes only your own entry", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		const now = new Date().toISOString();
		await call("/fossantir/api/admin/users", { method: "POST", body: JSON.stringify({ username: "fielder", displayName: "Jess Fielder", email: "fielder@example.com", password: "fielder password 1" }) });
		const other = (await login(server.origin, "fielder", "fielder password 1")).cookie;
		const room = await call("/gotham/api/v1/rooms", { method: "POST", body: JSON.stringify({ title: "Log room", status: "active", objects: [], tasks: [], members: [], log: [{ id: "l2", at: now, text: "My update" }] }) }).then((r) => r.json());
		await fetch(`${server.origin}/gotham/api/v1/rooms/${room.id}`, { method: "PUT", headers: { cookie: other, "content-type": "application/json", origin: server.origin }, body: JSON.stringify({ title: "Log room", status: "active", objects: [], tasks: [], members: [], log: [{ id: "l2", at: now, text: "My update" }, { id: "l1", at: now, text: "Their update" }] }) });
		expect((await readRoom(room.id)).log.map((l) => l.text)).toEqual(["My update", "Their update"]);
		await open(page, "Charts", room.id);
		await page.keyboard.press("3");
		await page.locator(".gx-wr-log li", { hasText: "My update" }).waitFor();
		await page.locator(".gx-wr-log li", { hasText: "Their update" }).click({ button: "right" });
		expect(await page.getByRole("menuitem", { name: "Delete entry" }).getAttribute("aria-disabled")).toBe("true");
		await page.locator(".bp6-context-menu-backdrop.bp6-popover-enter-done").waitFor();
		await page.keyboard.press("Escape");
		await until(() => page.locator(".bp6-menu").count(), 0);
		await page.locator(".gx-wr-log li", { hasText: "My update" }).click({ button: "right" });
		await page.locator(".bp6-menu-item", { hasText: /^Delete entry$/ }).click();
		await until(async () => (await readRoom(room.id)).log.map((l) => l.text), ["Their update"]);
		await page.keyboard.press("2");
		await page.locator(".gx-wr-table").waitFor();
	} finally {
		await browser.close();
	}
}, 240_000);
