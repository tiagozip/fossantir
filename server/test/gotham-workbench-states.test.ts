import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { chromium, type Page } from "playwright";
import { login, startServer } from "./auth-server";

const database = `${process.env.TEST_DB_PREFIX ?? ""}fossantir_test_workbench_states`;
const username = "root";
const password = "root password 1";
const localOrigin = process.env.WORKBENCH_STATES_ORIGIN;
let server: Awaited<ReturnType<typeof startServer>> | undefined;
let origin: string;
let cookie: string;
let boardId: string;

const cards = ["Permit review", "Records request"].map((title, index) => ({
	id: `case-${index}`,
	type: "case",
	pk: String(index),
	title,
	stage: "intake",
	priority: 1,
	checks: [false, false, false, false],
	assignee: "",
	created: "2025-10-20T12:00:00Z",
	log: [],
}));

beforeAll(async () => {
	server = localOrigin ? undefined : await startServer("fossantir_test_workbench_states", { FOSSANTIR_ADMIN_USERNAME: username, FOSSANTIR_ADMIN_PASSWORD: password, FOSSANTIR_PRODUCT: "gotham" });
	origin = localOrigin ?? server?.origin ?? "";
	cookie = (await login(origin, username, password)).cookie;
	const result = await fetch(`${origin}/gotham/api/v1/boards`, {
		method: "POST",
		headers: { cookie, origin, "content-type": "application/json" },
		body: JSON.stringify({ name: "Case review", cards }),
	});
	expect(result.ok).toBe(true);
	boardId = (await result.json()).id;
}, 240_000);

afterAll(async () => {
	if (!server) return;
	await server.stop();
	const admin = new SQL(process.env.FOSSANTIR_PG);
	try {
		await admin.unsafe(`drop database if exists ${database} with (force)`);
	} finally {
		await admin.close();
	}
}, 600000);

const openBoard = async (page: Page) => {
	const [name, value] = cookie.split("=");
	await page.context().addCookies([{ name, value, url: origin }]);
	await page.goto(`${origin}/workspace/targetWorkbench?board=${boardId}`);
	await selectCard(page, "Permit review");
};

const selectCard = (page: Page, title: string) => page.locator(".gx-wb-columns").getByRole("button", { name: new RegExp(title) }).click();

const object = (pk: string, data = {}) => ({ __apiName: "case", __primaryKey: pk, ...data });

const gate = () => {
	const { promise, resolve } = Promise.withResolvers<void>();
	return { promise, resolve };
};

test("does not seed a replacement board when the saved-board list fails", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let failed = true;
		let writes = 0;
		await page.route("**/gotham/api/v1/boards", (route) => {
			if (route.request().method() !== "GET") {
				writes++;
				return route.continue();
			}
			return failed ? route.fulfill({ status: 503 }) : route.fulfill({ json: { data: [{ id: boardId, name: "Case review", cards }] } });
		});
		const [name, value] = cookie.split("=");
		await page.context().addCookies([{ name, value, url: origin }]);
		await page.goto(`${origin}/workspace/targetWorkbench`);
		await page.getByText("Could not load board").waitFor();
		expect(await page.locator(".gx-wb-columns").count()).toBe(0);
		expect(writes).toBe(0);
		failed = false;
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await selectCard(page, "Permit review");
		expect(writes).toBe(0);
	} finally {
		await browser.close();
	}
});

test("returns focus to the selected card after closing details in both views", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.getByRole("button", { name: "Close details" }).click();
		expect(await page.evaluate(() => document.activeElement?.getAttribute("data-card-id"))).toBe("case-0");
		await page.getByRole("button", { name: "List view" }).click();
		const row = page.locator(".gx-wb-list tbody tr").filter({ hasText: "Permit review" });
		await row.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("button", { name: "Close details" }).click();
		expect(await row.evaluate((node) => document.activeElement === node)).toBe(true);
		await row.click();
		await page.getByRole("textbox", { name: "Search cards" }).fill("Records request");
		await page.getByRole("button", { name: "Close details" }).click();
		expect(await page.getByRole("textbox", { name: "Search cards" }).evaluate((node) => document.activeElement === node)).toBe(true);
	} finally {
		await browser.close();
	}
});

test("shows board loading and allows retrying a failed direct link", async () => {
	const browser = await chromium.launch();
	const release = gate();
	try {
		const page = await browser.newPage();
		let attempts = 0;
		await page.route(`**/gotham/api/v1/boards/${boardId}`, async (route) => {
			if (++attempts > 1) return route.continue();
			await release.promise;
			return route.fulfill({ status: 503 });
		});
		const [name, value] = cookie.split("=");
		await page.context().addCookies([{ name, value, url: origin }]);
		await page.goto(`${origin}/workspace/targetWorkbench?board=${boardId}`);
		await page.getByRole("status", { name: "Loading board" }).waitFor();
		release.resolve();
		await page.getByText("Could not load board").waitFor();
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await selectCard(page, "Permit review");
		expect(attempts).toBe(2);
	} finally {
		release.resolve();
		await browser.close();
	}
});

test("distinguishes a saved empty board from filtered results", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route(`**/gotham/api/v1/boards/${boardId}`, async (route) => {
			const response = await route.fetch();
			return route.fulfill({ json: { ...await response.json(), cards: [] } });
		});
		const [name, value] = cookie.split("=");
		await page.context().addCookies([{ name, value, url: origin }]);
		await page.goto(`${origin}/workspace/targetWorkbench?board=${boardId}`);
		await page.getByText("No cards", { exact: true }).waitFor();
		expect(await page.getByRole("button", { name: "Clear filters" }).count()).toBe(0);
		await page.getByRole("button", { name: "List view" }).click();
		await page.getByText("No cards", { exact: true }).waitFor();
		expect(await page.locator(".gx-wb-columns,.gx-wb-table").count()).toBe(0);
	} finally {
		await browser.close();
	}
});

test("reveals empty results and clears both priority and search filters", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
		await openBoard(page);
		await page.getByRole("tab", { name: "Activity" }).click();
		await page.getByText("No activity yet").waitFor();
		await page.getByRole("button", { name: "Close details" }).click();
		const collapse = page.getByRole("button", { name: "Collapse Intake" });
		await collapse.click();
		const folded = page.locator(".gx-wb-col.gx-folded");
		const expand = page.getByRole("button", { name: "Expand Intake" });
		expect(await expand.getAttribute("aria-expanded")).toBe("false");
		expect(await folded.getByText("Intake", { exact: true }).count()).toBe(1);
		expect(await folded.locator(".gx-wb-tag").innerText()).toBe("2");
		const foldedBox = await folded.boundingBox();
		const expandBox = await expand.boundingBox();
		expect(foldedBox?.width).toBe(54);
		expect(expandBox).toEqual(foldedBox);
		expect(await folded.evaluate((node) => getComputedStyle(node).boxShadow)).toBe("none");
		await expand.hover();
		expect(await expand.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgb(56, 62, 71)");
		await expand.click();
		const group = page.locator(".gx-wb-group-head").first();
		await group.click();
		expect(await group.getAttribute("aria-expanded")).toBe("false");
		await group.click();
		await page.getByRole("textbox", { name: "Search cards" }).fill("Records");
		await page.locator(".gx-wb-btn.gx-bordered").filter({ hasText: "Priority" }).click();
		await page.getByRole("menuitem", { name: "Priority 4" }).click();
		await page.keyboard.press("Escape");
		await page.getByText("No matching cards").waitFor();
		await page.getByRole("button", { name: "List view" }).click();
		await page.getByRole("button", { name: "Clear filters" }).click();
		expect(await page.locator(".gx-wb-list tbody tr").count()).toBe(2);
		expect(await page.getByRole("textbox", { name: "Search cards" }).inputValue()).toBe("");
	} finally {
		await browser.close();
	}
});

test("opens and dismisses board and card popovers without changing the selected case", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
		await openBoard(page);
		const detail = page.getByRole("complementary", { name: "Card details" });
		const openMenu = async (target: ReturnType<Page["locator"]>, item: string) => {
			await target.click();
			const menuItem = page.getByRole("menuitem", { name: item, exact: true });
			await menuItem.focus();
			await page.keyboard.press("Escape");
			await menuItem.waitFor({ state: "hidden" });
		};
		await openMenu(page.locator(".gx-wb-drop").filter({ hasText: "Time created" }), "Title");
		await openMenu(page.locator(".gx-wb-drop").filter({ hasText: "Priority" }), "Assignee");
		await openMenu(page.locator(".gx-wb-btn.gx-bordered").filter({ hasText: "Priority" }), "Show all");
		await openMenu(detail.getByRole("button", { name: "Move card" }), "Move to Triage");
		await openMenu(detail.getByRole("button", { name: "More actions" }), "Open dossier");
		await openMenu(detail.locator(".gx-wb-pick"), "Priority 2");
		await openMenu(detail.locator(".gx-wb-moveto-btn"), "Triage");
		await detail.getByRole("button", { name: "Close details" }).click();
		const card = page.locator(".gx-wb-columns").getByRole("button", { name: /Permit review/ });
		await card.hover();
		expect(await card.evaluate((button) => button.matches(":hover"))).toBe(true);
		await card.focus();
		expect(await card.evaluate((button) => button === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await detail.waitFor();
		expect(await card.evaluate((button) => button.classList.contains("gx-on"))).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("shows assignee search loading and empty results without assigning a person", async () => {
	const browser = await chromium.launch();
	const release = gate();
	try {
		const page = await browser.newPage();
		await openBoard(page);
		await page.route("**/gotham/api/users?*", async (route) => {
			if (new URL(route.request().url()).searchParams.get("q") !== "missing-person") return route.continue();
			await release.promise;
			return route.fulfill({ json: { data: [] } });
		});
		const picker = page.getByRole("combobox", { name: "Assigned to" });
		await picker.fill("missing-person");
		await page.getByText("Loading people", { exact: true }).waitFor();
		release.resolve();
		await page.getByText("No matching people", { exact: true }).waitFor();
		await picker.press("Escape");
		const board = await fetch(`${origin}/gotham/api/v1/boards/${boardId}`, { headers: { cookie } }).then((response) => response.json());
		expect(board.cards[0].assignee).toBe("");
	} finally {
		release.resolve();
		await browser.close();
	}
});

test("separates profile loading, failure, retry and empty results when switching cards", async () => {
	const browser = await chromium.launch();
	const release = gate();
	try {
		const page = await browser.newPage();
		await page.route("**/objects/case/0", (route) => route.fulfill({ json: object("0", { summary: "Permit submitted" }) }));
		let attempts = 0;
		await page.route("**/objects/case/1", async (route) => {
			if (++attempts > 1) return route.fulfill({ json: object("1") });
			await release.promise;
			return route.fulfill({ status: 503 });
		});
		await openBoard(page);
		await page.getByRole("tab", { name: "Profile" }).click();
		await page.getByText("Permit submitted").waitFor();
		await selectCard(page, "Records request");
		await page.getByRole("status", { name: "Loading profile" }).waitFor();
		expect(await page.getByText("Permit submitted").count()).toBe(0);
		release.resolve();
		await page.getByText("Could not load profile").waitFor();
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await page.getByText("No properties", { exact: true }).waitFor();
		expect(attempts).toBe(2);
	} finally {
		release.resolve();
		await browser.close();
	}
});

test("does not show delayed links from a previous card and retries a failed link query", async () => {
	const browser = await chromium.launch();
	const release = gate();
	const requested = gate();
	const completed = gate();
	try {
		const page = await browser.newPage();
		await page.route("**/objectTypes/case/outgoingLinkTypes", (route) => route.fulfill({ json: { data: [{ apiName: "related", displayName: "Related cases" }] } }));
		await page.route("**/objects/case/0/links/related?*", async (route) => {
			requested.resolve();
			await release.promise;
			await route.fulfill({ json: { data: [object("linked", { __title: "Related permit" })] } });
			completed.resolve();
		});
		let attempts = 0;
		await page.route("**/objects/case/1/links/related?*", (route) => ++attempts === 1 ? route.fulfill({ status: 503 }) : route.fulfill({ json: { data: [] } }));
		await openBoard(page);
		await page.getByRole("tab", { name: "Links" }).click();
		await page.getByRole("status", { name: "Loading links" }).waitFor();
		await requested.promise;
		await selectCard(page, "Records request");
		await page.getByText("Could not load links").waitFor();
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await page.getByText("No linked objects", { exact: true }).waitFor();
		release.resolve();
		await completed.promise;
		await page.getByText("No linked objects", { exact: true }).waitFor();
		expect(await page.getByText("Related permit").count()).toBe(0);
		expect(attempts).toBe(2);
	} finally {
		release.resolve();
		await browser.close();
	}
});
