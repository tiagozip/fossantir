import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Page } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
let boardId = "";

const call = (path: string, init: RequestInit = {}) => fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json" } });
const readBoard = () => call(`/gotham/api/v1/boards/${boardId}`).then((response) => response.json());

beforeAll(async () => {
	server = await startServer("fossantir_test_workbench_flows", { FOSSANTIR_ADMIN_USERNAME: "root", FOSSANTIR_ADMIN_PASSWORD: "root password 1", FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_DEMO_DATA: "1" });
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 240_000);

afterAll(async () => server?.stop());

const until = async (read: () => Promise<unknown>, want: unknown) => {
	const end = Date.now() + 10000;
	let got = await read();
	while (JSON.stringify(got) !== JSON.stringify(want) && Date.now() < end) {
		await Bun.sleep(100);
		got = await read();
	}
	expect(got).toEqual(want);
};

const openBoard = async (page: Page, priorities = [1, 2]) => {
	const now = new Date().toISOString();
	const board = await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: `Community cases ${crypto.randomUUID()}`, cards: ["Library access", "Park inspection"].map((title, index) => ({ id: `case-${index}`, type: "inv_events", pk: `E${index + 1}`, title, stage: "intake", priority: priorities[index] ?? 1, checks: [false, false, false, false], assignee: "", created: new Date(Date.now() - index * 60_000).toISOString(), log: [{ at: now, text: "Created" }] })) }) }).then((response) => response.json());
	boardId = board.id;
	await page.context().addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
	await page.goto(`${server.origin}/workspace/targetWorkbench?board=${encodeURIComponent(boardId)}`, { waitUntil: "networkidle" });
	await page.locator(".gx-wb-card").first().waitFor();
};

const openCards = async (page: Page, cards: { id: string; type: string; pk: string; title: string }[]) => {
	const now = new Date().toISOString();
	const board = await call("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: `Linked cases ${crypto.randomUUID()}`, cards: cards.map((card, index) => ({ ...card, stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: new Date(Date.now() - index * 60_000).toISOString(), log: [{ at: now, text: "Created" }] })) }) }).then((response) => response.json());
	boardId = board.id;
	await page.context().addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
	await page.goto(`${server.origin}/workspace/targetWorkbench?board=${encodeURIComponent(boardId)}`, { waitUntil: "networkidle" });
	await page.locator(".gx-wb-card").first().waitFor();
};

test("filter to linked objects keeps only the linked cards until the chip is cleared", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openCards(page, [
			{ id: "subject", type: "inv_people", pk: "P1", title: "Anja Vold" },
			{ id: "linked-event", type: "inv_events", pk: "E1", title: "Charter agreement signed" },
			{ id: "linked-org", type: "inv_organizations", pk: "O1", title: "Halden Maritime Logistics" },
			{ id: "other-event", type: "inv_events", pk: "E5", title: "Machine parts order" },
		]);
		await page.locator(".gx-wb-card", { hasText: "Anja Vold" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Filter to linked objects", exact: true }).click();
		await until(() => page.locator(".gx-wb-card .gx-wb-name").allInnerTexts(), ["Charter agreement signed", "Halden Maritime Logistics"]);
		expect(await page.getByText("Linked to Anja Vold", { exact: false }).count()).toBe(1);
		await page.getByRole("button", { name: "Clear linked filter", exact: true }).click();
		await until(() => page.locator(".gx-wb-card").count(), 4);
		expect(await page.getByText("Linked to Anja Vold", { exact: false }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("filtering to a card with no linked cards offers to clear the filter", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openCards(page, [
			{ id: "subject", type: "inv_people", pk: "P1", title: "Anja Vold" },
			{ id: "other-event", type: "inv_events", pk: "E5", title: "Machine parts order" },
		]);
		await page.locator(".gx-wb-card", { hasText: "Anja Vold" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Filter to linked objects", exact: true }).click();
		await page.getByText("No linked cards", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Clear filters", exact: true }).click();
		await until(() => page.locator(".gx-wb-card").count(), 2);
	} finally {
		await browser.close();
	}
}, 240_000);

test("copy properties puts the title and object properties on the clipboard", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ permissions: ["clipboard-read", "clipboard-write"] });
		await openCards(page, [{ id: "subject", type: "inv_people", pk: "P1", title: "Anja Vold" }]);
		await page.locator(".gx-wb-card", { hasText: "Anja Vold" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy properties", exact: true }).click();
		await until(async () => (await page.evaluate(() => navigator.clipboard.readText())).split("\n")[0], "Anja Vold");
		const text = await page.evaluate(() => navigator.clipboard.readText());
		expect(text).toContain("Role: director");
		expect(text).toContain("Nationality: Norway");
		expect(text).not.toContain("__");
	} finally {
		await browser.close();
	}
}, 240_000);

test("right-click selects its own card and copies the title in board and list views", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ permissions: ["clipboard-read", "clipboard-write"] });
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		await page.locator(".gx-wb-card", { hasText: "Park inspection" }).click({ button: "right" });
		expect(await page.locator(".gx-wb-panel-bar").textContent()).toContain("Park inspection");
		await page.getByRole("menuitem", { name: "Copy title", exact: true }).click();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Park inspection");
		await page.getByRole("button", { name: "List view", exact: true }).click();
		await page.locator(".gx-wb-table tbody tr", { hasText: "Library access" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy title", exact: true }).click();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Library access");
	} finally {
		await browser.close();
	}
}, 240_000);

test("context menu moves and archives only the clicked card and persists after reload", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Park inspection" }).click({ button: "right" });
		await page.getByText("Move to", { exact: true }).last().hover();
		await page.getByRole("menuitem", { name: "Triage", exact: true }).click();
		await until(async () => (await readBoard()).cards.map((card: { stage: string }) => card.stage), ["intake", "triage"]);
		await page.reload({ waitUntil: "networkidle" });
		await page.getByRole("group", { name: "Triage", exact: true }).locator(".gx-wb-card", { hasText: "Park inspection" }).waitFor();
		await page.locator(".gx-wb-card", { hasText: "Park inspection" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Archive card", exact: true }).click();
		await until(() => page.locator(".gx-wb-card").count(), 1);
		await until(async () => (await readBoard()).cards.map((card: { archived?: boolean }) => !!card.archived), [false, true]);
		expect(await page.locator(".gx-wb-panel").count()).toBe(0);
		await page.reload({ waitUntil: "networkidle" });
		await until(() => page.locator(".gx-wb-card").count(), 1);
		expect(await page.locator(".gx-wb-card").textContent()).toContain("Library access");
	} finally {
		await browser.close();
	}
}, 240_000);

test("drag and checklist completion record one transition and survive reload", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).dragTo(page.getByRole("group", { name: "Triage", exact: true }));
		await until(async () => (await readBoard()).cards[0].stage, "triage");
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		for (const name of ["Link a source object", "Add a summary", "Verify details", "Get approval"]) await page.getByRole("button", { name, exact: true }).click();
		await until(async () => (await readBoard()).cards[0].stage, "progress");
		expect((await readBoard()).cards[0].log.map((entry: { text: string }) => entry.text)).toEqual(["Created", "Moved to Triage", 'Completed "Link a source object"', 'Completed "Add a summary"', 'Completed "Verify details"', 'Completed "Get approval"', "Moved to In progress automatically"]);
		await page.reload({ waitUntil: "networkidle" });
		await page.getByRole("group", { name: "In progress", exact: true }).locator(".gx-wb-card", { hasText: "Library access" }).waitFor();
	} finally {
		await browser.close();
	}
}, 240_000);

test("choosing the current stage does not record a move", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		await page.getByRole("button", { name: "Move card", exact: true }).click();
		await page.getByRole("menuitem", { name: "Move to Intake", exact: true }).click();
		await page.waitForTimeout(700);
		expect((await readBoard()).cards[0].log.map((entry: { text: string }) => entry.text)).toEqual(["Created"]);
		await page.getByRole("button", { name: "Move card", exact: true }).click();
		await page.getByRole("menuitem", { name: "Move to Triage", exact: true }).click();
		await until(async () => (await readBoard()).cards[0].stage, "triage");
		expect((await readBoard()).cards[0].log.map((entry: { text: string }) => entry.text)).toEqual(["Created", "Moved to Triage"]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("list rows select the correct card with Enter and Space", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.getByRole("button", { name: "List view", exact: true }).click();
		const library = page.locator(".gx-wb-table tbody tr", { hasText: "Library access" });
		const park = page.locator(".gx-wb-table tbody tr", { hasText: "Park inspection" });
		await library.focus();
		await page.keyboard.press("Enter");
		expect(await page.locator(".gx-wb-panel-bar").textContent()).toContain("Library access");
		await park.focus();
		await page.keyboard.press("Space");
		expect(await page.locator(".gx-wb-panel-bar").textContent()).toContain("Park inspection");
		expect(await park.getAttribute("class")).toContain("gx-on");
		await library.focus();
		await page.keyboard.press("ArrowDown");
		expect(await park.evaluate((row) => row === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-wb-panel-bar").textContent()).toContain("Park inspection");
		await page.keyboard.press("ArrowDown");
		expect(await park.evaluate((row) => row === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowUp");
		expect(await library.evaluate((row) => row === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-wb-panel-bar").textContent()).toContain("Park inspection");
		await page.keyboard.press("Enter");
		expect(await page.locator(".gx-wb-panel-bar").textContent()).toContain("Library access");
	} finally {
		await browser.close();
	}
}, 240_000);

test("search, priority filters and detail controls affect the intended card", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.getByRole("textbox", { name: "Search cards", exact: true }).fill("library");
		expect(await page.locator(".gx-wb-card").count()).toBe(1);
		expect(await page.locator(".gx-wb-card").textContent()).toContain("Library access");
		await page.getByRole("textbox", { name: "Search cards", exact: true }).fill("");
		await page.locator(".gx-wb-btn.gx-bordered").filter({ hasText: /^Priority$/ }).click();
		await page.getByRole("menuitem", { name: "Priority 2", exact: true }).click();
		expect(await page.locator(".gx-wb-card").count()).toBe(1);
		expect(await page.locator(".gx-wb-card").textContent()).toContain("Park inspection");
		await page.getByRole("menuitem", { name: "Show all", exact: true }).click();
		await page.getByRole("menuitem", { name: "Show all", exact: true }).waitFor({ state: "hidden" });
		await until(() => page.locator(".gx-wb-card").count(), 2);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		await page.getByRole("button", { name: "Star card", exact: true }).click();
		await page.getByRole("button", { name: /Priority:\s*Priority 1/ }).click();
		await page.getByRole("menuitem", { name: "Priority 3", exact: true }).click();
		await until(async () => {
			const card = (await readBoard()).cards[0];
			return { priority: card.priority, starred: card.starred };
		}, { priority: 3, starred: true });
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		expect(await page.getByRole("button", { name: "Unstar card", exact: true }).getAttribute("aria-pressed")).toBe("true");
		expect(await page.getByRole("button", { name: /Priority:\s*Priority 3/ }).count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("dragging within a priority group reorders cards and shows insertion marker", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page, [1, 1]);
		const first = page.locator(".gx-wb-card", { hasText: "Library access" });
		const second = page.locator(".gx-wb-card", { hasText: "Park inspection" });
		expect(await page.locator(".gx-wb-group", { hasText: "Priority 1" }).locator(".gx-wb-card .gx-wb-name").allInnerTexts()).toEqual(["Library access", "Park inspection"]);
		const from = await first.boundingBox();
		const to = await second.boundingBox();
		if (!from || !to) throw new Error("cards not visible");
		await page.mouse.move(from.x + 30, from.y + 20);
		await page.mouse.down();
		await page.mouse.move(to.x + 30, to.y + to.height - 5, { steps: 12 });
		await page.mouse.move(to.x + 31, to.y + to.height - 5);
		await until(() => second.evaluate((element) => getComputedStyle(element, "::before").content), '""');
		expect(await second.getAttribute("class")).toContain("gx-insert-after");
		await page.mouse.up();
		await until(() => page.locator(".gx-wb-group", { hasText: "Priority 1" }).locator(".gx-wb-card .gx-wb-name").allInnerTexts(), ["Park inspection", "Library access"]);
		await until(async () => (await readBoard()).cardOrder?.slice(0, 2), ["case-1", "case-0"]);
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-wb-card").first().waitFor();
		expect(await page.locator(".gx-wb-group", { hasText: "Priority 1" }).locator(".gx-wb-card .gx-wb-name").allInnerTexts()).toEqual(["Park inspection", "Library access"]);
		await first.dragTo(second, { targetPosition: { x: 30, y: 4 } });
		await until(async () => (await readBoard()).cardOrder?.slice(0, 2), ["case-0", "case-1"]);
		expect(await page.locator(".gx-wb-group", { hasText: "Priority 1" }).locator(".gx-wb-card .gx-wb-name").allInnerTexts()).toEqual(["Library access", "Park inspection"]);
		expect(await page.locator(".gx-insert-before, .gx-insert-after").count()).toBe(0);
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-wb-card").first().waitFor();
		expect(await page.locator(".gx-wb-group", { hasText: "Priority 1" }).locator(".gx-wb-card .gx-wb-name").allInnerTexts()).toEqual(["Library access", "Park inspection"]);
	} finally {
		await browser.close();
	}
}, 240_000);


test("reordering filtered cards preserves hidden cards and other priority groups", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page, [1, 1]);
		const board = await readBoard();
		const source = board.cards[0];
		const cards = ["Review A", "Hidden", "Review B", "Other priority"].map((title, index) => ({ ...source, id: `case-${index}`, title, priority: index === 3 ? 2 : 1, created: new Date(Date.now() - index * 60000).toISOString() }));
		expect((await call(`/gotham/api/v1/boards/${boardId}`, { method: "PUT", body: JSON.stringify({ cards }) })).ok).toBe(true);
		await page.reload({ waitUntil: "networkidle" });
		await page.getByRole("textbox", { name: "Search cards", exact: true }).fill("Review");
		await page.locator(".gx-wb-card", { hasText: "Review A" }).dragTo(page.locator(".gx-wb-card", { hasText: "Review B" }), { targetPosition: { x: 30, y: 60 } });
		await until(async () => (await readBoard()).cardOrder, ["case-1", "case-2", "case-0", "case-3"]);
		await page.getByRole("textbox", { name: "Search cards", exact: true }).fill("");
		expect(await page.locator(".gx-wb-card .gx-wb-name").allInnerTexts()).toEqual(["Hidden", "Review B", "Review A", "Other priority"]);
		await page.getByRole("button", { name: "Custom order", exact: true }).click();
		await page.getByRole("menuitem", { name: "Title", exact: true }).click();
		expect(await page.locator(".gx-wb-card .gx-wb-name").allInnerTexts()).toEqual(["Hidden", "Review A", "Review B", "Other priority"]);
		await page.getByRole("button", { name: "Title", exact: true }).click();
		await page.getByRole("menuitem", { name: "Custom order", exact: true }).click();
		expect(await page.locator(".gx-wb-card .gx-wb-name").allInnerTexts()).toEqual(["Hidden", "Review B", "Review A", "Other priority"]);
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-wb-card").first().waitFor();
		expect(await page.locator(".gx-wb-card .gx-wb-name").allInnerTexts()).toEqual(["Hidden", "Review B", "Review A", "Other priority"]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("stage options move or archive every visible card in that column with one activity entry each", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page, [1, 2]);
		await page.getByRole("textbox", { name: "Search cards", exact: true }).fill("library");
		await page.getByRole("button", { name: "Intake options", exact: true }).click();
		await page.getByText("Move all 1 cards to", { exact: true }).hover();
		await page.getByRole("menuitem", { name: "Review", exact: true }).click();
		await until(async () => (await readBoard()).cards.map((card: { stage: string }) => card.stage), ["review", "intake"]);
		expect((await readBoard()).cards[0].log.map((entry: { text: string }) => entry.text)).toEqual(["Created", "Moved to Review"]);
		expect((await readBoard()).cards[1].log.map((entry: { text: string }) => entry.text)).toEqual(["Created"]);
		await page.getByRole("textbox", { name: "Search cards", exact: true }).fill("");
		await page.getByRole("button", { name: "Intake options", exact: true }).click();
		await page.getByRole("menuitem", { name: "Archive all 1 cards", exact: true }).click();
		await until(async () => (await readBoard()).cards.map((card: { archived?: boolean }) => !!card.archived), [false, true]);
		await until(() => page.locator(".gx-wb-card").count(), 1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("File new board saves the open board and opens an empty one", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		await page.getByRole("button", { name: "Move card", exact: true }).click();
		await page.getByRole("menuitem", { name: "Move to Triage", exact: true }).click();
		await until(async () => (await readBoard()).cards[0].stage, "triage");
		const opened = boardId;
		await page.getByRole("button", { name: "File", exact: true }).click();
		await page.getByRole("menuitem", { name: "New board", exact: true }).click();
		await page.getByText("No cards", { exact: true }).waitFor();
		expect(await page.locator(".gx-wb-card").count()).toBe(0);
		expect(await page.locator(".gx-wb-panel").count()).toBe(0);
		const boards = await call("/gotham/api/v1/boards").then((response) => response.json()).then((body) => body.data);
		const fresh = boards.find((item: { name: string; cards: unknown[] }) => item.name === "Untitled board" && !item.cards.length);
		expect(fresh).toBeDefined();
		boardId = opened;
		expect((await readBoard()).cards[0].stage).toBe("triage");
	} finally {
		await browser.close();
	}
}, 240_000);

test("add card searches objects, adds one to the first stage and selects an existing card instead", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openCards(page, [{ id: "subject", type: "inv_people", pk: "P1", title: "Anja Vold" }]);
		await page.getByRole("button", { name: "Add card", exact: true }).click();
		await page.getByRole("combobox", { name: "Search objects to add", exact: true }).fill("Tomas Reiner");
		await page.getByRole("option", { name: /Tomas Reiner/ }).first().click();
		await until(() => page.locator(".gx-wb-card .gx-wb-name").allInnerTexts(), ["Anja Vold", "Tomas Reiner"]);
		expect(await page.locator(".gx-wb-panel-bar").textContent()).toContain("Tomas Reiner");
		await until(async () => {
			const added = (await readBoard()).cards.find((entry: { title: string }) => entry.title === "Tomas Reiner");
			return added && { stage: added.stage, priority: added.priority, log: added.log.map((entry: { text: string }) => entry.text) };
		}, { stage: "intake", priority: 2, log: ["Created"] });
		await page.getByRole("button", { name: "Add card", exact: true }).click();
		await page.getByRole("combobox", { name: "Search objects to add", exact: true }).fill("Anja Vold");
		await page.getByRole("option", { name: /Anja Vold/ }).first().click();
		await until(() => page.locator(".gx-wb-card").count(), 2);
		expect(await page.locator(".gx-wb-panel-bar").textContent()).toContain("Anja Vold");
	} finally {
		await browser.close();
	}
}, 240_000);

test("Escape closes the details pane unless a menu or text field has focus", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		await page.getByRole("button", { name: "Move card", exact: true }).click();
		await page.getByRole("menuitem", { name: "Move to Triage", exact: true }).waitFor();
		await page.keyboard.press("Escape");
		await page.waitForTimeout(300);
		expect(await page.locator(".gx-wb-panel").count()).toBe(1);
		if (await page.getByRole("menuitem", { name: "Move to Triage", exact: true }).isVisible()) await page.getByRole("menuitem", { name: "Move to Triage", exact: true }).click();
		await page.getByRole("menuitem", { name: "Move to Triage", exact: true }).waitFor({ state: "hidden" });
		expect(await page.locator(".gx-wb-panel").count()).toBe(1);
		await page.getByRole("textbox", { name: "Search cards", exact: true }).focus();
		await page.keyboard.press("Escape");
		expect(await page.locator(".gx-wb-panel").count()).toBe(1);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).focus();
		await page.keyboard.press("Escape");
		await page.locator(".gx-wb-panel").waitFor({ state: "detached" });
		expect(await page.locator(".gx-wb-card.gx-on").count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("dragging a card onto another priority group changes its priority and stage", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page, [1, 2]);
		const source = page.locator(".gx-wb-card", { hasText: "Library access" });
		const target = page.locator(".gx-wb-card", { hasText: "Park inspection" });
		await source.dragTo(target, { targetPosition: { x: 30, y: 10 } });
		await until(async () => { const first = (await readBoard()).cards[0]; return [first.priority, first.stage]; }, [2, "intake"]);
		const after = await readBoard();
		expect(after.cards[0].priority).toBe(2);
		expect(after.cards[0].log.map((entry: { text: string }) => entry.text)).toEqual(["Created", "Priority changed to 2"]);
		const me = await call("/gotham/api/users/me").then((response) => response.json());
		expect(after.cards[0].log.at(-1).by).toBe(me.id);
		await until(() => page.locator(".gx-wb-group", { hasText: "Priority 2" }).locator(".gx-wb-card").count(), 2);
	} finally {
		await browser.close();
	}
}, 240_000);

test("dragging a card onto a priority group in a different stage moves and reprioritizes it", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page, [1, 2]);
		await page.locator(".gx-wb-card", { hasText: "Park inspection" }).click({ button: "right" });
		await page.getByText("Move to", { exact: true }).last().hover();
		await page.getByRole("menuitem", { name: "Triage", exact: true }).click();
		await until(async () => (await readBoard()).cards[1].stage, "triage");
		await page.reload({ waitUntil: "networkidle" });
		const source = page.locator(".gx-wb-card", { hasText: "Library access" });
		const target = page.getByRole("group", { name: "Triage", exact: true }).locator(".gx-wb-card", { hasText: "Park inspection" });
		await source.dragTo(target, { targetPosition: { x: 30, y: 10 } });
		await until(async () => (await readBoard()).cards[0].stage, "triage");
		const after = await readBoard();
		expect(after.cards[0].priority).toBe(2);
		expect(after.cards[0].log.map((entry: { text: string }) => entry.text)).toEqual(["Created", "Moved to Triage", "Priority changed to 2"]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("grouping by assignee reassigns a card dropped on another assignee group", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page, [1, 1]);
		const me = await call("/gotham/api/users/me").then((response) => response.json());
		const board = await readBoard();
		const cards = board.cards.map((card: { id: string }) => (card.id === "case-1" ? { ...card, assignee: me.id } : card));
		expect((await call(`/gotham/api/v1/boards/${boardId}`, { method: "PUT", body: JSON.stringify({ cards }) })).ok).toBe(true);
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-wb-drop", { hasText: "Priority" }).click();
		await page.getByRole("menuitem", { name: "Assignee", exact: true }).click();
		await page.locator(".gx-wb-group", { hasText: "Unassigned" }).waitFor();
		await page.locator(".gx-wb-card", { hasText: "Library access" }).dragTo(page.locator(".gx-wb-card", { hasText: "Park inspection" }), { targetPosition: { x: 30, y: 10 } });
		await until(async () => (await readBoard()).cards[0].assignee, me.id);
		expect((await readBoard()).cards[0].log.map((entry: { text: string }) => entry.text)).toEqual(["Created", `Assigned to ${me.displayName}`]);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).dragTo(page.getByRole("group", { name: /Unassigned/ }), { targetPosition: { x: 30, y: 10 } }).catch(() => undefined);
	} finally {
		await browser.close();
	}
}, 240_000);

test("links tab adds a linked object as a card and shows a card already on the board", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openCards(page, [
			{ id: "subject", type: "inv_people", pk: "P1", title: "Anja Vold" },
			{ id: "linked-org", type: "inv_organizations", pk: "O1", title: "Halden Maritime Logistics" },
		]);
		await page.locator(".gx-wb-card", { hasText: "Anja Vold" }).click();
		await page.getByRole("tab", { name: "Links", exact: true }).click();
		await page.getByRole("button", { name: "Show card for Halden Maritime Logistics", exact: true }).click();
		expect(await page.locator(".gx-wb-panel-bar").textContent()).toContain("Halden Maritime Logistics");
		expect(await page.locator(".gx-wb-card").count()).toBe(2);
		await page.locator(".gx-wb-card", { hasText: "Anja Vold" }).click();
		await page.getByRole("tab", { name: "Links", exact: true }).click();
		await page.getByRole("button", { name: /^Add .* as a card$/ }).first().click();
		await until(() => page.locator(".gx-wb-card").count(), 3);
		await until(async () => (await readBoard()).cards.length, 3);
		const added = (await readBoard()).cards[2];
		expect(added.stage).toBe("intake");
		expect(added.type).toBe("inv_events");
		expect(await page.locator(".gx-wb-panel-bar").textContent()).toContain(added.title);
	} finally {
		await browser.close();
	}
}, 240_000);

test("adding an object whose card was archived creates a fresh card", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openCards(page, [{ id: "subject", type: "inv_people", pk: "P2", title: "Tomas Reiner" }]);
		await page.locator(".gx-wb-card", { hasText: "Tomas Reiner" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Archive card", exact: true }).click();
		await until(() => page.locator(".gx-wb-card").count(), 0);
		await page.getByRole("button", { name: "Add card", exact: true }).first().click();
		await page.getByRole("combobox", { name: "Search objects to add", exact: true }).fill("Tomas Reiner");
		await page.getByRole("option", { name: /Tomas Reiner/ }).first().click();
		await until(() => page.locator(".gx-wb-card").count(), 1);
		await until(async () => (await readBoard()).cards.map((card: { archived?: boolean }) => !!card.archived), [true, false]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("reopening a step after the automatic move keeps the card where it is and the next completion advances it once more", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		for (const name of ["Link a source object", "Add a summary", "Verify details", "Get approval"]) await page.getByRole("button", { name, exact: true }).click();
		await until(async () => (await readBoard()).cards[0].stage, "triage");
		await page.getByRole("button", { name: "Get approval", exact: true }).click();
		await page.waitForTimeout(700);
		expect((await readBoard()).cards[0].stage).toBe("triage");
		await page.getByRole("button", { name: "Get approval", exact: true }).click();
		await until(async () => (await readBoard()).cards[0].stage, "progress");
		const texts = (await readBoard()).cards[0].log.map((entry: { text: string }) => entry.text);
		expect(texts.filter((text: string) => text.startsWith("Moved to"))).toEqual(["Moved to Triage automatically", "Moved to In progress automatically"]);
		expect(texts).toContain('Reopened "Get approval"');
	} finally {
		await browser.close();
	}
}, 240_000);

test("the automatic move footer advances the card now and disables itself in the last column", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		expect(await page.locator(".gx-wb-foot").textContent()).toContain("Moves to Triage once this checklist is complete");
		await page.getByRole("button", { name: "Move to Triage now", exact: true }).click();
		await until(async () => (await readBoard()).cards[0].stage, "triage");
		expect((await readBoard()).cards[0].checks).toEqual([false, false, false, false]);
		for (const stage of ["In progress", "Review", "Done"]) {
			await page.getByRole("button", { name: `Move to ${stage} now`, exact: true }).click();
			await page.waitForTimeout(500);
		}
		await until(async () => (await readBoard()).cards[0].stage, "done");
		expect(await page.locator(".gx-wb-foot").textContent()).toContain("This card is in the last column");
		expect(await page.getByRole("button", { name: "No next column", exact: true }).isDisabled()).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("Escape then an immediate Tab leaves focus on the trigger for every workbench menu", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		const focused = () => page.evaluate(() => {
			const el = document.activeElement as HTMLElement | null;
			return { portal: !!el?.closest(".bp6-portal"), label: el?.getAttribute("aria-label") ?? el?.textContent?.trim() ?? "" };
		});
		const menus: [string, () => ReturnType<Page["locator"]>][] = [
			["Time created", () => page.locator(".gx-wb-drop").first()],
			["Priority", () => page.locator(".gx-wb-drop").nth(1)],
			["Priority filter", () => page.locator(".gx-wb-btn.gx-bordered").filter({ hasText: /^Priority$/ })],
			["Intake options", () => page.getByRole("button", { name: "Intake options", exact: true })],
			["Move card", () => page.getByRole("button", { name: "Move card", exact: true })],
			["More actions", () => page.getByRole("button", { name: "More actions", exact: true })],
			["Card priority", () => page.getByRole("button", { name: /Priority:\s*Priority 1/ })],
			["Move to", () => page.locator(".gx-wb-moveto-btn")],
		];
		for (const [name, trigger] of menus) {
			await trigger().click();
			const item = page.locator(".bp6-portal .bp6-menu-item").first();
			await item.waitFor();
			await item.focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			await page.waitForTimeout(450);
			const after = await focused();
			expect(after.portal, `${name} focus left in the closing portal`).toBe(false);
			expect(after.label, `${name} focus fell to the page`).not.toBe("");
			await trigger().focus();
		}
	} finally {
		await browser.close();
	}
}, 240_000);

test("Escape then an immediate Shift+Tab on a menu leaves focus on the trigger", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		const trigger = page.locator(".gx-wb-drop").first();
		await trigger.click();
		await page.locator(".bp6-portal .bp6-menu-item").first().waitFor();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Shift+Tab");
		await page.waitForTimeout(450);
		await until(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.className.includes("gx-wb-drop")), true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("back to back Escape and Tab loops, and Tab past the last item, never strand focus in a workbench menu", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		const stranded = () => page.evaluate(() => {
			const active = document.activeElement;
			return !active || active === document.body || !!active.closest(".bp6-portal");
		});
		const triggers = [page.locator(".gx-wb-drop").first(), page.getByRole("button", { name: "Intake options", exact: true }), page.getByRole("button", { name: "Move card", exact: true }), page.getByRole("button", { name: "More actions", exact: true })];
		const misses: string[] = [];
		for (const [index, trigger] of triggers.entries()) {
			for (let round = 0; round < 8; round++) {
				for (const key of ["Tab", "Shift+Tab"]) {
					await trigger.focus();
					await page.keyboard.press("Enter");
					await page.locator(".bp6-portal .bp6-menu-item").first().waitFor();
					await page.keyboard.press("Escape");
					await page.keyboard.press(key);
					await page.waitForTimeout(250);
					if (await stranded()) misses.push(`${index}:${round}:${key}`);
				}
			}
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.locator(".bp6-portal .bp6-menu-item").last().focus();
			await page.keyboard.press("Tab");
			await page.waitForTimeout(400);
			if (await stranded()) misses.push(`${index}:tabout`);
			await until(() => page.locator(".bp6-portal .bp6-menu").count(), 0);
			if (await stranded()) misses.push(`${index}:afterclose`);
		}
		expect(misses).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("the card context menu is keyboard operable and returns focus to its card", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		const card = page.locator(".gx-wb-card", { hasText: "Library access" });
		const focusedText = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent?.trim());
		const onCard = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.classList.contains("gx-wb-card") ?? false);
		await card.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy title", exact: true }).waitFor();
		expect(await focusedText()).toBe("Copy title");
		await page.keyboard.press("ArrowDown");
		expect(await focusedText()).toBe("Copy properties");
		await page.keyboard.press("ArrowUp");
		await page.keyboard.press("ArrowUp");
		expect(await focusedText()).toBe("Archive card");
		await page.keyboard.press("Home");
		expect(await focusedText()).toBe("Copy title");
		await page.keyboard.press("End");
		expect(await focusedText()).toBe("Archive card");
		await page.keyboard.press("Escape");
		await until(() => onCard(), true);
		await card.focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Copy title", exact: true }).waitFor();
		await page.keyboard.press("Tab");
		await until(() => onCard(), true);
		expect(await page.locator(".bp6-portal .bp6-menu").count()).toBe(0);
		const misses: number[] = [];
		for (let round = 0; round < 10; round++) {
			await card.click({ button: "right" });
			await page.getByRole("menuitem", { name: "Copy title", exact: true }).waitFor();
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			await page.waitForTimeout(250);
			const stranded = await page.evaluate(() => {
				const active = document.activeElement;
				return !active || active === document.body || !!active.closest(".bp6-portal");
			});
			if (stranded) misses.push(round);
		}
		expect(misses).toEqual([]);
		await card.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Archive card", exact: true }).click();
		await until(() => page.locator(".gx-wb-card").count(), 1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("arrow keys move through every workbench menu and the Move to submenu opens and closes from the keyboard", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		const focusedText = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent?.replace("Open sub menu", "").trim());
		const menus: [string, () => ReturnType<Page["locator"]>, string[]][] = [
			["sort", () => page.locator(".gx-wb-drop").first(), ["Time created", "Title", "Time created"]],
			["group", () => page.locator(".gx-wb-drop").nth(1), ["Priority", "Assignee", "Object type"]],
			["stage", () => page.getByRole("button", { name: "Intake options", exact: true }), ["Move all 2 cards to", "Archive all 2 cards", "Move all 2 cards to"]],
			["more", () => page.getByRole("button", { name: "More actions", exact: true }), ["Open dossier", "Add to graph", "Add to map"]],
		];
		for (const [name, trigger, expected] of menus) {
			await trigger().focus();
			await page.keyboard.press("Enter");
			await page.locator(".bp6-portal .bp6-menu-item").first().waitFor();
			const seen = [await focusedText()];
			await page.keyboard.press("ArrowDown");
			seen.push(await focusedText());
			await page.keyboard.press("ArrowDown");
			seen.push(await focusedText());
			if (name === "stage") expect(seen.slice(0, 2)).toEqual(expected.slice(0, 2));
			else expect(seen, name).toEqual(expected);
			await page.keyboard.press("Escape");
			await until(() => page.locator(".bp6-portal .bp6-menu").count(), 0);
		}
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy title", exact: true }).waitFor();
		for (let step = 0; step < 3; step++) await page.keyboard.press("ArrowDown");
		expect(await focusedText()).toBe("Move to");
		await page.keyboard.press("ArrowRight");
		await until(() => focusedText(), "Triage");
		await page.waitForTimeout(200);
		await page.keyboard.press("ArrowDown");
		await until(() => focusedText(), "In progress");
		await page.waitForTimeout(200);
		await page.keyboard.press("ArrowLeft");
		await until(() => focusedText(), "Move to");
		await page.waitForTimeout(200);
		await page.keyboard.press("ArrowRight");
		await until(() => focusedText(), "Triage");
		await page.waitForTimeout(200);
		await page.keyboard.press("ArrowDown");
		await until(() => focusedText(), "In progress");
		await page.waitForTimeout(200);
		await page.keyboard.press("Enter");
		await until(async () => (await readBoard()).cards[0].stage, "progress");
		expect((await readBoard()).cards[0].log.map((entry: { text: string }) => entry.text)).toEqual(["Created", "Moved to In progress"]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("arrow keys move between board cards and across columns, skipping collapsed columns", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1504, height: 843 } });
		await openCards(page, [
			{ id: "a1", type: "inv_people", pk: "P1", title: "Alpha" },
			{ id: "a2", type: "inv_people", pk: "P2", title: "Bravo" },
			{ id: "c1", type: "inv_people", pk: "P3", title: "Charlie" },
			{ id: "d1", type: "inv_people", pk: "P4", title: "Delta" },
		]);
		const board = await readBoard();
		const stages: Record<string, string> = { a1: "intake", a2: "intake", c1: "progress", d1: "done" };
		const cards = board.cards.map((card: { id: string }) => ({ ...card, stage: stages[card.id] }));
		expect((await call(`/gotham/api/v1/boards/${boardId}`, { method: "PUT", body: JSON.stringify({ cards }) })).ok).toBe(true);
		await page.reload({ waitUntil: "networkidle" });
		await page.locator(".gx-wb-card").first().waitFor();
		const focused = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.querySelector(".gx-wb-name")?.textContent ?? "none");
		const press = async (key: string) => {
			await page.keyboard.press(key);
			await page.waitForTimeout(100);
			return focused();
		};
		await page.locator(".gx-wb-card", { hasText: "Alpha" }).focus();
		expect(await press("ArrowDown")).toBe("Bravo");
		expect(await press("ArrowDown")).toBe("Bravo");
		expect(await press("ArrowUp")).toBe("Alpha");
		expect(await press("ArrowRight")).toBe("Charlie");
		expect(await press("ArrowRight")).toBe("Delta");
		expect(await press("ArrowRight")).toBe("Delta");
		expect(await press("ArrowLeft")).toBe("Charlie");
		expect(await press("Home")).toBe("Alpha");
		expect(await press("End")).toBe("Delta");
		await page.getByRole("button", { name: "Collapse In progress", exact: true }).click();
		await page.locator(".gx-wb-card", { hasText: "Alpha" }).focus();
		expect(await press("ArrowRight")).toBe("Delta");
		await page.keyboard.press("Home");
		await page.keyboard.press("Enter");
		await page.keyboard.press("Space");
		expect(await page.locator(".gx-wb-panel-bar").textContent()).toContain("Alpha");
		await page.getByRole("textbox", { name: "Search cards", exact: true }).focus();
		await page.keyboard.press("ArrowDown");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Search cards");
	} finally {
		await browser.close();
	}
}, 240_000);

test("Ctrl+F focuses and selects the card search, and does nothing while a menu is open", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		const search = page.getByRole("textbox", { name: "Search cards", exact: true });
		await search.fill("Park");
		await page.locator(".gx-wb-card").first().focus();
		await page.keyboard.press("Control+f");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Search cards");
		expect(await page.evaluate(() => { const input = document.activeElement as HTMLInputElement; return (input.selectionEnd ?? 0) - (input.selectionStart ?? 0); })).toBe(4);
		await page.keyboard.press("Escape");
		await search.fill("");
		await page.locator(".gx-wb-card").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy title", exact: true }).waitFor();
		await page.keyboard.press("Control+f");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).not.toBe("Search cards");
	} finally {
		await browser.close();
	}
}, 240_000);

test("Escape in the card search clears the query first and leaves the details pane open", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).click();
		await page.locator(".gx-wb-panel-bar").waitFor();
		const search = page.getByRole("textbox", { name: "Search cards", exact: true });
		await search.fill("Park");
		await search.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true });
		expect(await search.inputValue()).toBe("Park");
		await page.keyboard.press("Escape");
		expect(await search.inputValue()).toBe("");
		expect(await page.locator(".gx-wb-card").count()).toBe(2);
		expect(await page.locator(".gx-wb-panel-bar").count()).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("a refused clipboard write shows an error toast for Copy title and Copy properties", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) }, configurable: true }));
		await page.locator(".gx-wb-card", { hasText: "Park inspection" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy title", exact: true }).click();
		const toast = page.getByText("Could not copy to the clipboard", { exact: true });
		await toast.waitFor();
		await toast.waitFor({ state: "detached" });
		await page.locator(".gx-wb-card", { hasText: "Park inspection" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy properties", exact: true }).click();
		await toast.waitFor();
	} finally {
		await browser.close();
	}
}, 240_000);

test("archiving a card offers Undo that restores it and logs Restored", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.locator(".gx-wb-card", { hasText: "Park inspection" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Archive card", exact: true }).click();
		await page.getByText("Card archived", { exact: true }).waitFor();
		expect(await page.locator(".gx-wb-card").count()).toBe(1);
		await page.getByRole("button", { name: "Undo", exact: true }).click();
		await page.locator(".gx-wb-card", { hasText: "Park inspection" }).waitFor();
		expect(await page.locator(".gx-wb-card").count()).toBe(2);
		await until(
			async () => (await readBoard()).cards.find((card: { title: string }) => card.title === "Park inspection").log.map((entry: { text: string }) => entry.text),
			["Created", "Archived", "Restored"],
		);
		expect((await readBoard()).cards.find((card: { title: string }) => card.title === "Park inspection").archived).toBe(false);
	} finally {
		await browser.close();
	}
}, 240_000);

test("Delete on a focused card archives it in board and list views, and focus moves to a neighbour", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.getByRole("textbox", { name: "Search cards", exact: true }).focus();
		await page.keyboard.press("Delete");
		expect(await page.locator(".gx-wb-card").count()).toBe(2);
		await page.locator(".gx-wb-card", { hasText: "Library access" }).focus();
		await page.keyboard.press("Delete");
		await until(() => page.locator(".gx-wb-card").count(), 1);
		await until(() => page.evaluate(() => document.activeElement?.textContent?.includes("Park inspection") ?? false), true);
		await page.getByRole("button", { name: "List view", exact: true }).click();
		await page.locator(".gx-wb-table tbody tr", { hasText: "Park inspection" }).focus();
		await page.keyboard.press("Backspace");
		await until(() => page.locator(".gx-wb-table tbody tr").count(), 0);
		await until(async () => (await readBoard()).cards.map((card: { archived?: boolean }) => !!card.archived), [true, true]);
	} finally {
		await browser.close();
	}
}, 240_000);
