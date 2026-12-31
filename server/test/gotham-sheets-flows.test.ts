import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";
import { csvFileName } from "../../web/gotham/sheets-select";
import { login, startServer } from "./auth-server";

const scratch = mkdtempSync(join(tmpdir(), "fossantir-sheets-flows-"));
let server: Awaited<ReturnType<typeof startServer>>;
let browser: Browser;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_sheets_flows", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "sheets-flows-pass",
		FOSSANTIR_GOTHAM_STATE: scratch,
	});
	cookie = (await login(server.origin, "admin", "sheets-flows-pass")).cookie;
	await fetch(`${server.origin}/fossantir/api/admin/product`, {
		method: "PUT",
		headers: { cookie, origin: server.origin, "content-type": "application/json" },
		body: JSON.stringify({ product: "gotham" }),
	});
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

const openSheet = async () => {
	const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
	await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
	const page = await context.newPage();
	await page.goto(`${server.origin}/workspace/sheets?type=inv_people`);
	await page.waitForSelector(".gx-sh-table tbody tr", { timeout: 120_000 });
	return { context, page, rows: page.locator(".gx-sh-table tbody tr"), cell: (row: number) => page.locator(".gx-sh-table tbody tr").nth(row).locator("td").nth(5) };
};

test("clicking a row selects it, shift extends the range and escape clears it", async () => {
	const { context, page, cell } = await openSheet();
	try {
		await cell(0).click();
		expect(await page.locator("tr[aria-selected=true]").count()).toBe(1);
		await cell(2).click({ modifiers: ["Shift"] });
		expect(await page.locator("tr[aria-selected=true]").count()).toBe(3);
		expect(await page.locator(".gx-sh-foot-text").first().textContent()).toContain("3 of");
		await cell(0).click();
		expect(await page.locator("tr[aria-selected=true]").count()).toBe(1);
		await page.keyboard.press("Escape");
		expect(await page.locator("tr[aria-selected=true]").count()).toBe(0);
		expect(await page.locator(".gx-sh-foot-text").first().textContent()).toBe("Select rows to triage them or send them to another app");
	} finally {
		await context.close();
	}
}, 240_000);

test("the row menu acts on the whole selection and offers the dossier only for one row", async () => {
	const { context, page, cell } = await openSheet();
	try {
		await cell(1).click();
		await cell(3).click({ modifiers: ["Shift"] });
		await cell(2).click({ button: "right" });
		const menu = page.locator(".bp6-menu").last();
		await menu.waitFor();
		expect(await menu.innerText()).toContain("3 selected rows");
		expect(await menu.getByText("Open in dossier").count()).toBe(0);
		expect(await menu.getByText("Send to graph").count()).toBe(1);
		await menu.getByText("Escalated").click();
		await page.waitForTimeout(1500);
		for (const row of [1, 2, 3]) expect(await page.locator(".gx-sh-table tbody tr").nth(row).locator(".gx-sh-status").textContent()).toBe("Escalated");
		expect(await page.locator(".gx-sh-table tbody tr").nth(0).locator(".gx-sh-status").textContent()).toBe("New");
		await page.keyboard.press("Escape");
		await cell(0).click({ button: "right" });
		const single = page.locator(".bp6-menu").last();
		await single.waitFor();
		expect(await single.getByText("Open in dossier").count()).toBe(1);
		expect(await page.locator("tr[aria-selected=true]").count()).toBe(1);
	} finally {
		await context.close();
	}
}, 240_000);

test("number keys set the status of the selection and the sheet keeps it", async () => {
	const { context, page, cell } = await openSheet();
	try {
		await cell(4).click();
		await cell(5).click({ modifiers: ["Shift"] });
		await page.keyboard.press("2");
		await page.waitForTimeout(1500);
		expect(await page.locator(".gx-sh-table tbody tr").nth(4).locator(".gx-sh-status").textContent()).toBe("Reviewed");
		const saved = await (await fetch(`${server.origin}/gotham/api/v1/sheets`, { headers: { cookie } })).json();
		const sheet = saved.data.at(-1);
		expect(sheet.objectType).toBe("inv_people");
		expect(Object.values(sheet.statuses)).toContain("Reviewed");
		expect(Object.keys(sheet.statuses).length).toBeGreaterThanOrEqual(2);
		const filter = page.locator(".gx-sh-filters input").nth(1);
		await filter.fill("o");
		await filter.press("3");
		expect(await filter.inputValue()).toBe("o3");
		expect(await page.locator(".gx-sh-table tbody tr:not(.gx-sh-nomatch)").count()).toBe(0);
		expect(await page.getByText("No rows match").count()).toBe(1);
		expect(await filter.evaluate((el) => el === document.activeElement)).toBe(true);
		await filter.press("Backspace");
		expect(await filter.inputValue()).toBe("o");
		expect(await page.locator(".gx-sh-table tbody tr").count()).toBeGreaterThan(0);
		await filter.fill("");
		for (const row of [4, 5]) expect(await page.locator(".gx-sh-table tbody tr").nth(row).locator(".gx-sh-status").textContent()).toBe("Reviewed");
	} finally {
		await context.close();
	}
}, 240_000);

test("arrow keys move the focused row, shift extends, space toggles and enter opens the dossier", async () => {
	const { context, page } = await openSheet();
	try {
		const selected = () => page.locator("tr[aria-selected=true]").count();
		const focused = () => page.locator(".gx-sh-focus").getAttribute("data-pk");
		await page.keyboard.press("ArrowDown");
		expect(await focused()).toBe("P1");
		expect(await selected()).toBe(1);
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Shift+ArrowDown");
		expect(await focused()).toBe("P3");
		expect(await selected()).toBe(2);
		await page.keyboard.press("ArrowUp");
		expect(await focused()).toBe("P2");
		expect(await selected()).toBe(1);
		await page.keyboard.press(" ");
		expect(await selected()).toBe(0);
		await page.keyboard.press("Enter");
		await page.waitForURL(/\/workspace\/dossier\?object=inv_people\/P2$/);
	} finally {
		await context.close();
	}
}, 240_000);

test("the column menu hides a column, saves it with the sheet and brings it back", async () => {
	const { context, page, rows } = await openSheet();
	try {
		const headers = () => page.locator(".gx-sh-table thead tr").first().locator("th").allInnerTexts();
		const before = await headers();
		expect(before.join("|")).toContain("Role");
		const cells = await rows.nth(0).locator("td").count();
		await page.getByLabel("Role column menu").click();
		await page.getByText("Hide column").click();
		await page.waitForTimeout(1500);
		expect((await headers()).join("|")).not.toContain("Role");
		const saved = await (await fetch(`${server.origin}/gotham/api/v1/sheets`, { headers: { cookie } })).json();
		expect(saved.data.at(-1).hiddenColumns.length).toBe(1);
		await page.getByLabel("Title column menu").click();
		await page.getByText("Configure columns").hover();
		await page.getByRole("menuitem", { name: "Role" }).click();
		await page.waitForTimeout(1500);
		expect((await headers()).join("|")).toContain("Role");
		expect(await rows.nth(0).locator("td").count()).toBe(cells);
	} finally {
		await context.close();
	}
}, 240_000);

test("the row menu exports the selection as csv in displayed sort order with every visible column", async () => {
	const { context, page, cell } = await openSheet();
	try {
		const original = await page.locator(".gx-sh-title").allTextContents();
		await page.getByLabel("Title column menu").click();
		await page.getByRole("menuitem", { name: "Sort descending", exact: true }).click();
		const titles = await page.locator(".gx-sh-title").allTextContents();
		expect(titles).not.toEqual(original);
		await cell(0).click();
		await cell(titles.length - 1).click({ modifiers: ["Shift"] });
		await cell(Math.floor(titles.length / 2)).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Export to CSV" }).hover();
		const download = page.waitForEvent("download");
		await page.getByRole("menuitem", { name: `${titles.length} selected rows` }).click();
		const file = await download;
		expect(file.suggestedFilename()).toBe("Inv people sheet.csv");
		const text = await Bun.file(await file.path()).text();
		const lines = text.split("\r\n");
		expect(lines.length).toBe(titles.length + 1);
		expect(lines[0]).toContain("Status,Title");
		expect(lines[0]).toContain("Role");
		expect(lines.slice(1).map((line) => line.split(",")[1])).toEqual(titles);
	} finally {
		await context.close();
	}
}, 240_000);

test("the per row status popover and the footer set status menu both save", async () => {
	const { context, page, rows, cell } = await openSheet();
	try {
		await rows.nth(6).locator(".gx-sh-status").click();
		await page.getByRole("menuitem", { name: /Dismissed/ }).click();
		await page.waitForTimeout(1200);
		expect(await rows.nth(6).locator(".gx-sh-status").textContent()).toBe("Dismissed");
		await cell(7).click();
		await page.getByRole("button", { name: "Set status" }).click();
		await page.getByRole("menuitem", { name: /Reviewed/ }).click();
		await page.waitForTimeout(1200);
		expect(await rows.nth(7).locator(".gx-sh-status").textContent()).toBe("Reviewed");
		const saved = await (await fetch(`${server.origin}/gotham/api/v1/sheets`, { headers: { cookie } })).json();
		const statuses = saved.data.at(-1).statuses;
		expect(Object.values(statuses)).toContain("Dismissed");
		expect(Object.values(statuses)).toContain("Reviewed");
	} finally {
		await context.close();
	}
}, 240_000);

test("double-clicking a row opens its dossier and ctrl+C copies the selection", async () => {
	const { context, page, cell } = await openSheet();
	try {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await cell(0).click();
		await cell(1).click({ modifiers: ["Shift"] });
		await page.keyboard.press("Control+c");
		await page.waitForTimeout(300);
		const clip = await page.evaluate(() => navigator.clipboard.readText());
		const lines = clip.split("\n");
		expect(lines.length).toBe(3);
		expect(lines[0]).toContain("Role");
		await cell(3).dblclick();
		await page.waitForURL(/\/workspace\/dossier\?object=inv_people\/P4$/);
	} finally {
		await context.close();
	}
}, 240_000);

test("a blocked clipboard says so instead of reporting a copy, and a retry succeeds", async () => {
	const { context, page, cell } = await openSheet();
	try {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await page.addInitScript(() => {
			const real = navigator.clipboard.writeText.bind(navigator.clipboard);
			(window as unknown as { blockClipboard: boolean }).blockClipboard = true;
			navigator.clipboard.writeText = (text: string) =>
				(window as unknown as { blockClipboard: boolean }).blockClipboard ? Promise.reject(new Error("denied")) : real(text);
		});
		await page.reload();
		await page.waitForSelector(".gx-sh-table tbody tr");
		await cell(0).click();
		await page.keyboard.press("Control+c");
		await page.getByText("Could not copy 1 row: clipboard blocked").waitFor();
		await page.evaluate(() => {
			(window as unknown as { blockClipboard: boolean }).blockClipboard = false;
		});
		await page.keyboard.press("Control+c");
		await page.getByText("Copied 1 row").waitFor();
		const clip = await page.evaluate(() => navigator.clipboard.readText());
		expect(clip.split("\n").length).toBe(2);
	} finally {
		await context.close();
	}
}, 240_000);

test("a sheet title with path characters exports to a clean file name", async () => {
	const { context, page, cell } = await openSheet();
	try {
		await cell(0).click();
		await page.keyboard.press("2");
		await page.waitForTimeout(1500);
		const saved = await (await fetch(`${server.origin}/gotham/api/v1/sheets`, { headers: { cookie } })).json();
		const id = saved.data.at(-1).id;
		const renamed = await fetch(`${server.origin}/gotham/api/v1/sheets/${encodeURIComponent(id)}`, {
			method: "PUT",
			headers: { cookie, origin: server.origin, "content-type": "application/json" },
			body: JSON.stringify({ title: "Q3/Q4 review: north" }),
		});
		expect(renamed.status).toBe(200);
		const stored = String((await renamed.json()).title);
		await page.goto(`${server.origin}/workspace/sheets?sheet=${encodeURIComponent(id)}`);
		await page.waitForSelector(".gx-sh-table tbody tr");
		await cell(0).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Export to CSV" }).hover();
		const download = page.waitForEvent("download");
		await page.getByRole("menuitem", { name: "This row" }).click();
		const name = (await download).suggestedFilename();
		expect(name).toBe(csvFileName(stored));
		expect(name).not.toMatch(/[/\\:*?"<>|]/);
		expect(name.endsWith(".csv")).toBe(true);
	} finally {
		await context.close();
	}
}, 240_000);
