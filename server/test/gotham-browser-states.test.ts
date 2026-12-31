import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "playwright";
import { capToken } from "../../scripts/cap-token.cjs";

const origin = process.env.BROWSER_STATES_ORIGIN ?? "http://localhost:8918";

describe.skipIf(!process.env.BROWSER_STATES_ORIGIN)("Browser states in Chromium", () => {
let browser: Browser;
let page: Page;

beforeAll(async () => {
	const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
	browser = await chromium.launch();
	page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
	const login = await page.request.post(`${origin}/login/password`, {
		headers: { origin },
		data: { username: "admin", password: "browser-states-pass", capToken: await capToken(origin) },
	});
	expect(login.ok()).toBe(true);
	const product = await page.request.put(`${origin}/fossantir/api/admin/product`, { headers: { origin }, data: { product: "gotham" } });
	expect(product.ok()).toBe(true);
	const existing = await page.request.get(`${origin}/gotham/api/v1/documents`).then((response) => response.json());
	const samples = [
		{ title: "Quarterly supplier review", body: "The quarterly review covered four suppliers across the northern region." },
		{ title: "Field visit notes", body: "The site visit took place on a Tuesday morning." },
	];
	for (const sample of samples) {
		const doc = existing.data.find((item: { title: string; source?: string }) => item.title === sample.title && !item.source);
		const response = await page.request.fetch(`${origin}/gotham/api/v1/documents${doc ? `/${doc.id}` : ""}`, { method: doc ? "PUT" : "POST", headers: { origin }, data: { ...sample, annotations: [] } });
		expect(response.ok()).toBe(true);
	}
	await page.goto(`${origin}/workspace/browser`);
	await page.locator('.gx-br-list[aria-busy="false"]').waitFor();
	await page.locator(".gx-br-result").first().waitFor();
}, 240_000);

afterAll(async () => {
	await browser?.close();
});

test("applies keyword mode only when Search runs", async () => {
	const keyword = page.getByRole("textbox", { name: "Keyword", exact: true });
	await keyword.fill("quarterly review covered");
	await page.getByRole("button", { name: "Search", exact: true }).click();
	expect(await page.locator(".gx-br-result").count()).toBeGreaterThan(0);
	await page.getByRole("combobox").selectOption("title only");
	expect(await page.locator(".gx-br-result").count()).toBeGreaterThan(0);
	await page.getByRole("button", { name: "Search", exact: true }).click();
	await page.getByRole("heading", { name: "No matching documents" }).waitFor();
	await page.locator(".gx-br-view").getByRole("button", { name: "Clear filters" }).click();
	await page.getByRole("combobox").selectOption("matches");
});

test("keeps filtered-out documents out of the reader and recovers through clear filters", async () => {
	await page.getByRole("textbox", { name: "Keyword", exact: true }).fill("no-such-document-7cf0d3");
	await page.getByRole("button", { name: "Search", exact: true }).click();
	await page.getByRole("heading", { name: "No matching documents" }).waitFor();
	expect(await page.getByRole("heading", { name: "No matching documents" }).evaluate((element: Element) => getComputedStyle(element).color)).toBe("rgb(28, 33, 39)");
	expect(await page.locator(".gx-br-result").count()).toBe(0);
	expect(await page.locator(".gx-br-doccard").count()).toBe(0);
	await page.screenshot({ path: "/tmp/gotham-browser-states-empty.png" });
	await page.locator(".gx-br-view").getByRole("button", { name: "Clear filters" }).click();
	await page.locator(".gx-br-doccard").waitFor();
	expect(await page.locator('.gx-br-result[aria-pressed="true"]').count()).toBe(1);
});

test("shows the active sort and keeps the multi-type picker open", async () => {
	await page.getByRole("button", { name: "relevance", exact: true }).click();
	expect(await page.getByRole("menuitemradio", { name: "relevance", exact: true }).getAttribute("aria-checked")).toBe("true");
	await page.getByRole("menuitemradio", { name: "title", exact: true }).click();
	await page.getByRole("button", { name: "title", exact: true }).click();
	expect(await page.getByRole("menuitemradio", { name: "title", exact: true }).getAttribute("aria-checked")).toBe("true");
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Pick types" }).click();
	await page.getByRole("menuitemcheckbox", { name: "Document", exact: true }).click();
	expect(await page.getByRole("menuitemcheckbox", { name: "Document", exact: true }).getAttribute("aria-checked")).toBe("true");
	await page.screenshot({ path: "/tmp/gotham-browser-states-types.png" });
	await page.getByRole("menuitemcheckbox", { name: "Document", exact: true }).click();
	expect(await page.getByRole("menuitemcheckbox", { name: "Document", exact: true }).getAttribute("aria-checked")).toBe("false");
	await page.getByRole("button", { name: "Pick types" }).click();
	await page.getByRole("menuitemcheckbox", { name: "Document", exact: true }).waitFor({ state: "hidden" });
});

test("returns focus to the sort trigger after keyboard selection", async () => {
	const trigger = page.locator(".gx-br-sortby");
	await trigger.focus();
	await page.keyboard.press("Enter");
	const title = page.getByRole("menuitemradio", { name: "title", exact: true });
	await title.focus();
	await page.keyboard.press("Enter");
	await page.getByRole("menuitemradio", { name: "title", exact: true }).waitFor({ state: "hidden" });
	expect(await trigger.evaluate((element: Element) => document.activeElement === element)).toBe(true);
});

test("navigates menu items from the keyboard and skips disabled actions", async () => {
	const trigger = page.locator(".gx-br-sortby");
	await trigger.focus();
	await page.keyboard.press("Enter");
	await page.getByRole("menuitemradio", { name: "relevance", exact: true }).focus();
	await page.keyboard.press("ArrowDown");
	expect(await page.getByRole("menuitemradio", { name: "title", exact: true }).evaluate((item: Element) => document.activeElement === item)).toBe(true);
	await page.keyboard.press("End");
	expect(await page.getByRole("menuitemradio", { name: "highlights", exact: true }).evaluate((item: Element) => document.activeElement === item)).toBe(true);
	await page.keyboard.press("Home");
	expect(await page.getByRole("menuitemradio", { name: "relevance", exact: true }).evaluate((item: Element) => document.activeElement === item)).toBe(true);
	await page.keyboard.press("Escape");
});

test("keeps inactive reader tabs legible on the light surface", async () => {
	const documentTab = page.getByRole("tab", { name: "Document", exact: true });
	expect(await documentTab.getAttribute("aria-selected")).toBe("false");
	expect(await documentTab.evaluate((element: Element) => getComputedStyle(element).color)).toBe("rgb(28, 33, 39)");
	await documentTab.focus();
	await page.keyboard.press("Enter");
	expect(await documentTab.getAttribute("aria-selected")).toBe("true");
	await page.getByRole("tab", { name: "Overview", exact: true }).click();
});

test("bulk actions operate on visible results, not the current document", async () => {
	await page.keyboard.press("Escape");
	const keyword = page.getByRole("textbox", { name: "Keyword", exact: true });
	await keyword.fill("Quarterly supplier review");
	await page.getByRole("button", { name: "Search", exact: true }).click();
	await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
	const menu = page.locator(".gx-br-menu .bp6-menu:visible");
	await menu.getByRole("menuitem", { name: "Open all objects in new tab" }).waitFor();
	expect(await menu.getByRole("menuitem", { name: "Open all objects in new tab" }).count()).toBe(1);
	expect(await menu.getByRole("menuitem", { name: "Download 1 object as .docx" }).count()).toBe(1);
	expect(await menu.getByRole("menuitem", { name: "Delete document" }).count()).toBe(0);
	const downloaded = page.waitForEvent("download");
	await menu.getByRole("menuitem", { name: "Download 1 object as .docx" }).click();
	const download = await downloaded;
	expect(download.suggestedFilename()).toBe("browser-results-1.docx");
	const path = await download.path();
	expect(path).toBeTruthy();
	const bytes = new Uint8Array(await Bun.file(path ?? "").arrayBuffer());
	expect(new TextDecoder().decode(bytes.slice(0, 2))).toBe("PK");
	expect(bytes.length).toBeGreaterThan(1000);
	const archive = Bun.spawn(["unzip", "-p", path ?? "", "word/document.xml"], { stdout: "pipe", stderr: "pipe" });
	const xml = await new Response(archive.stdout).text();
	expect(await archive.exited).toBe(0);
	expect(xml).toContain("Quarterly supplier review");
	expect(xml).toContain("The quarterly review covered");
	await menu.waitFor({ state: "hidden" });
	await keyword.fill("no-results-bulk-action-8e0a");
	await page.getByRole("button", { name: "Search", exact: true }).click();
	await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
	expect(await menu.getByRole("menuitem", { name: "Open all objects in new tab" }).isDisabled()).toBe(true);
	expect(await menu.getByRole("menuitem", { name: "Download 0 objects as .docx" }).isDisabled()).toBe(true);
	await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
	await page.locator(".gx-br-filters-head").getByRole("button", { name: "Clear filters" }).click();
});

test("reports export failure in results and permits retry", async () => {
	const route = "**/gotham/api/browser/export/docx";
	let requests = 0;
	const release = Promise.withResolvers<void>();
	await page.route(route, async (request) => {
		requests += 1;
		if (requests === 1) {
			await release.promise;
			return request.fulfill({ status: 503, json: {} });
		}
		return request.continue();
	});
	const toolbar = page.locator(".gx-br-results-head");
	const results = page.getByRole("region", { name: "Results" });
	const download = () => page.getByRole("menuitem", { name: /^Download \d+ objects? as \.docx$/ });
	try {
		await toolbar.getByRole("button", { name: "Actions", exact: true }).click();
		await download().click();
		await results.getByRole("status").filter({ hasText: "Exporting results" }).waitFor();
		await toolbar.getByRole("button", { name: "Actions", exact: true }).click();
		expect(await download().getAttribute("aria-disabled")).toBe("true");
		await page.getByRole("textbox", { name: "Keyword", exact: true }).click();
		release.resolve();
		await results.getByRole("alert").filter({ hasText: "Could not export results. Try again." }).waitFor();
		expect(await page.locator(".gx-br-view").getByText("Could not export results", { exact: false }).count()).toBe(0);
		expect(requests).toBe(1);
		await toolbar.getByRole("button", { name: "Actions", exact: true }).click();
		const file = page.waitForEvent("download");
		await download().click();
		expect((await file).suggestedFilename()).toEndWith(".docx");
		expect(await results.getByRole("alert").count()).toBe(0);
		expect(requests).toBe(2);
	} finally {
		release.resolve();
		await page.unroute(route);
	}
});

test("does not show a late export failure for a new search", async () => {
	const route = "**/gotham/api/browser/export/docx";
	const release = Promise.withResolvers<void>();
	await page.route(route, async (request) => {
		await release.promise;
		await request.fulfill({ status: 503, json: {} });
	});
	const results = page.getByRole("region", { name: "Results" });
	const pending = results.getByRole("status").filter({ hasText: "Exporting results" });
	try {
		await results.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: /^Download \d+ objects? as \.docx$/ }).click();
		await pending.waitFor();
		await page.getByRole("textbox", { name: "Keyword", exact: true }).fill("Field visit notes");
		await page.getByRole("button", { name: "Search", exact: true }).click();
		await results.locator(".gx-br-result").filter({ hasText: "Field visit notes" }).waitFor();
		release.resolve();
		await pending.waitFor({ state: "hidden" });
		expect(await results.getByRole("alert").count()).toBe(0);
	} finally {
		release.resolve();
		await page.unroute(route);
		await page.locator(".gx-br-filters-head").getByRole("button", { name: "Clear filters" }).click();
	}
});

test("rejects invalid and oversized Word exports", async () => {
	for (const data of [{ documents: [] }, { documents: [null] }, { documents: [{ title: "Missing body" }] }]) {
		const response = await page.request.post(`${origin}/gotham/api/browser/export/docx`, { data });
		expect(response.status()).toBe(400);
	}
	const oversized = await page.request.post(`${origin}/gotham/api/browser/export/docx`, { data: { documents: [{ title: "Oversized", body: "x".repeat(1_000_001) }] } });
	expect(oversized.status()).toBe(413);
});

test("submits a new list on Enter", async () => {
	await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
	await page.getByRole("menuitem", { name: "Add all objects to new list", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "New list" });
	const name = `Keyboard list ${crypto.randomUUID()}`;
	await dialog.getByRole("textbox", { name: "List name" }).fill(name);
	await dialog.getByRole("textbox", { name: "List name" }).press("Enter");
	await dialog.waitFor({ state: "hidden" });
	const response = await page.request.get(`${origin}/gotham/api/v1/lists`).then((result) => result.json());
	expect(response.data.some((item: { title: string }) => item.title === name)).toBe(true);
});

test("creates a persistent result list and adds results without duplicates", async () => {
	const toolbar = page.locator(".gx-br-results-head");
	await toolbar.getByRole("button", { name: "Actions", exact: true }).click();
	await page.getByRole("menuitem", { name: "Add all objects to new list", exact: true }).click();
	const name = `Browser list ${crypto.randomUUID()}`;
	await page.getByRole("textbox", { name: "List name" }).fill(name);
	await page.getByRole("button", { name: "Create list", exact: true }).click();
	await page.getByRole("dialog", { name: "New list" }).waitFor({ state: "hidden" });
	const listResponse = await page.request.get(`${origin}/gotham/api/v1/lists`);
	const list = (await listResponse.json()).data.find((item: { title: string }) => item.title === name);
	expect(list.members.length).toBeGreaterThan(0);
	await toolbar.getByRole("button", { name: "Actions", exact: true }).click();
	await page.getByRole("menuitem", { name: /^Add \d+ objects? to list$/ }).click();
	await page.getByRole("combobox", { name: "List", exact: true }).selectOption(list.id);
	await page.getByRole("button", { name: "Add", exact: true }).click();
	await page.getByRole("dialog", { name: "Add to list" }).waitFor({ state: "hidden" });
	const updated = await page.request.get(`${origin}/gotham/api/v1/lists/${list.id}`).then((response) => response.json());
	expect(updated.members.length).toBe(list.members.length);
});

test("removes only the filtered results from a persisted list", async () => {
	const members = [{ id: "kept", title: "Kept entry" }, { id: "removed", title: "Removed entry" }];
	const originHeaders = { origin };
	const created = await page.request.post(`${origin}/gotham/api/v1/documents`, { headers: originHeaders, data: { title: `Removal fixture ${crypto.randomUUID()}`, body: "Text", annotations: [] } });
	expect(created.ok()).toBe(true);
	const document = await created.json();
	const response = await page.request.post(`${origin}/gotham/api/v1/lists`, { headers: originHeaders, data: { title: "Removal fixture", members: [members[0], { ...members[1], id: document.id, title: document.title }] } });
	expect(response.ok()).toBe(true);
	const list = await response.json();
	try {
		await page.reload();
		const keyword = page.getByRole("textbox", { name: "Keyword", exact: true });
		await keyword.fill(document.title);
		await page.getByRole("button", { name: "Search", exact: true }).click();
		await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Remove from list", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Remove from list" });
		await dialog.getByRole("combobox", { name: "List", exact: true }).selectOption(list.id);
		await dialog.getByRole("button", { name: "Remove", exact: true }).click();
		await dialog.waitFor({ state: "hidden" });
		const updated = await page.request.get(`${origin}/gotham/api/v1/lists/${list.id}`).then((result) => result.json());
		expect(updated.members).toEqual([members[0]]);
	} finally {
		await page.request.delete(`${origin}/gotham/api/v1/lists/${list.id}`, { headers: originHeaders });
		await page.request.delete(`${origin}/gotham/api/v1/documents/${document.id}`, { headers: originHeaders });
		await page.reload();
		await page.locator('.gx-br-list[aria-busy="false"]').waitFor();
	}
});

test("recovers from failed list loading and offers creation for an empty list picker", async () => {
	let reads = 0;
	const release = Promise.withResolvers<void>();
	const route = "**/gotham/api/v1/lists";
	await page.route(route, async (request) => {
		reads += 1;
		if (reads === 1) {
			await release.promise;
			return request.fulfill({ status: 503, json: {} });
		}
		return request.fulfill({ json: { data: [] } });
	});
	try {
		await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions" }).click();
		await page.getByRole("menuitem", { name: /^Add \d+ objects? to list$/ }).click();
		const picker = page.getByRole("dialog", { name: "Add to list" });
		await picker.getByRole("status", { name: "Loading lists" }).waitFor();
		expect(await picker.getByRole("button", { name: "Add", exact: true }).isDisabled()).toBe(true);
		release.resolve();
		await picker.getByRole("alert").getByText("Could not load lists.").waitFor();
		await picker.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		await picker.getByText("No lists yet.").waitFor();
		const newList = picker.getByRole("button", { name: "New list", exact: true });
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "New list");
		expect(await newList.evaluate((button: Element) => document.activeElement === button)).toBe(true);
		await newList.press("Enter");
		await page.getByRole("dialog", { name: "New list" }).getByRole("textbox", { name: "List name" }).waitFor();
		expect(reads).toBe(2);
		await page.getByRole("dialog", { name: "New list" }).getByRole("button", { name: "Cancel", exact: true }).click();
	} finally {
		release.resolve();
		await page.unroute(route);
	}
});

test("keeps result lists private to their creator", async () => {
	const list = await page.request.post(`${origin}/gotham/api/v1/lists`, { headers: { origin }, data: { title: "Private list", members: [] } }).then((response) => response.json());
	const username = `browser-list-${crypto.randomUUID()}`;
	const created = await page.request.post(`${origin}/fossantir/api/admin/users`, { headers: { origin }, data: { username, displayName: "List reader", email: `${username}@example.test`, password: "browser-list-user-pass" } });
	expect(created.ok()).toBe(true);
	const context = await browser.newContext();
	try {
		const loggedIn = await context.request.post(`${origin}/login/password`, { headers: { origin }, data: { username, password: "browser-list-user-pass", capToken: await capToken(origin) } });
		expect(loggedIn.ok()).toBe(true);
		const listings = await context.request.get(`${origin}/gotham/api/v1/lists`).then((response) => response.json());
		expect(listings.data.some((item: { id: string }) => item.id === list.id)).toBe(false);
		const single = await context.request.get(`${origin}/gotham/api/v1/lists/${list.id}`);
		expect(single.status()).toBe(404);
		const update = await context.request.put(`${origin}/gotham/api/v1/lists/${list.id}`, { headers: { origin }, data: { title: "Changed" } });
		expect(update.status()).toBe(404);
	} finally {
		await context.close();
	}
});

test("renders both actions menus using the reference menu surface", async () => {
	await page.keyboard.press("Escape");
	for (const selector of [".gx-br-results-head", ".gx-br-objhead"]) {
		await page.locator(selector).getByRole("button", { name: "Actions", exact: true }).click();
		const menu = page.locator(".gx-br-menu .bp6-menu:visible");
		expect(await menu.evaluate((el: Element) => getComputedStyle(el).backgroundColor)).toBe("rgb(54, 63, 72)");
		await page.locator(selector).getByRole("button", { name: "Actions", exact: true }).click();
		await menu.waitFor({ state: "hidden" });
	}
});

test("renders the compact bulk menu with the measured muted text", async () => {
	await page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true }).click();
	const menu = page.locator(".gx-br-bulk-menu .bp6-menu:visible");
	expect(await menu.evaluate((element: HTMLElement) => getComputedStyle(element).width)).toBe("160px");
	expect(await menu.getByRole("menuitem", { name: "Open all objects in new tab" }).evaluate((element: Element) => getComputedStyle(element).color)).toBe("rgb(184, 190, 199)");
	await page.keyboard.press("Escape");
});

test("guards dialog create state against duplicates and failed writes", async () => {
	let posts = 0;
	const failure = Promise.withResolvers<void>();
	await page.route("**/gotham/api/v1/documents", async (route) => {
		if (route.request().method() !== "POST") return route.continue();
		posts += 1;
		if (posts !== 1) return route.continue();
		await failure.promise;
		return route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
	});
	await page.getByRole("button", { name: "New document", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "New document" });
	const title = dialog.getByRole("textbox", { name: "Title", exact: true });
	const create = dialog.getByRole("button", { name: "Create", exact: true });
	const draftTitle = `Create failure check ${crypto.randomUUID()}`;
	await title.fill(draftTitle);
	try {
		await create.evaluate((button: HTMLButtonElement) => {
			button.click();
			button.click();
		});
		expect(await title.getAttribute("readonly")).not.toBeNull();
		await page.keyboard.press("Escape");
		expect(await dialog.isVisible()).toBe(true);
	} finally {
		failure.resolve();
	}
	await dialog.getByRole("alert").getByText("Could not create the document. Try again.").waitFor();
	expect(posts).toBe(1);
	expect(await title.inputValue()).toBe(draftTitle);
	expect(await create.isEnabled()).toBe(true);
	await create.click();
	await dialog.waitFor({ state: "hidden" });
	await page.locator(".gx-br-filters-head").getByRole("button", { name: "Clear filters" }).click();
	await page.locator(".gx-br-objtitle").getByText(draftTitle, { exact: true }).waitFor();
	expect(posts).toBe(2);
	await page.unroute("**/gotham/api/v1/documents");
});

test("does not reopen an old document when its delayed save completes", async () => {
	const results = page.locator(".gx-br-result");
	expect(await results.count()).toBeGreaterThan(1);
	const first = results.filter({ hasText: "Quarterly supplier review" }).first();
	const second = results.filter({ hasText: "Field visit notes" }).first();
	const firstTitle = await first.locator(".gx-br-result-title").innerText();
	const secondTitle = await second.locator(".gx-br-result-title").innerText();
	await first.click();
	const release = Promise.withResolvers<void>();
	let writes = 0;
	const started = Promise.withResolvers<void>();
	const pattern = "**/gotham/api/v1/documents/*";
	await page.route(pattern, async (route) => {
		if (route.request().method() !== "PUT") return route.continue();
		writes += 1;
		started.resolve();
		await release.promise;
		return route.continue();
	});
	try {
		await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save", exact: true }).click();
		await started.promise;
		await second.click();
		expect(await page.locator(".gx-br-objtitle").innerText()).toBe(secondTitle);
		release.resolve();
		await page.getByText("Saving changes", { exact: true }).waitFor({ state: "hidden" });
		expect(writes).toBe(1);
		expect(await page.locator(".gx-br-objtitle").innerText()).toBe(secondTitle);
		expect(await page.locator(".gx-br-objtitle").innerText()).not.toBe(firstTitle);
	} finally {
		release.resolve();
		await page.unroute(pattern);
	}
});

test("keeps annotation controls unavailable while a document write is pending", async () => {
	await page.locator(".gx-br-result").filter({ hasText: "Field visit notes" }).first().click();
	const body = page.locator(".gx-br-body");
	await body.evaluate((element: Element) => {
		const text = [...element.querySelectorAll("span")].find((node) => node.textContent?.includes("site visit"))?.firstChild;
		if (!text) throw new Error("text not found");
		const start = text.textContent?.indexOf("site visit") ?? -1;
		const range = document.createRange();
		range.setStart(text, start);
		range.setEnd(text, start + "site visit".length);
		getSelection()?.removeAllRanges();
		getSelection()?.addRange(range);
		document.dispatchEvent(new MouseEvent("mouseup"));
	});
	const tag = page.locator(".gx-br-doccard").getByRole("button", { name: "Tag", exact: true });
	expect(await tag.isEnabled()).toBe(true);
	expect(await tag.evaluate((element: Element) => getComputedStyle(element).color)).toBe("rgb(28, 33, 39)");
	const release = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	let writes = 0;
	const pattern = "**/gotham/api/v1/documents/*";
	await page.route(pattern, async (route) => {
		if (route.request().method() !== "PUT") return route.continue();
		writes += 1;
		started.resolve();
		await release.promise;
		return route.continue();
	});
	try {
		await tag.click();
		await started.promise;
		await page.getByText("Saving changes", { exact: true }).waitFor();
		expect(await tag.isDisabled()).toBe(true);
		await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions", exact: true }).click();
		expect(await page.getByRole("menuitem", { name: "Save", exact: true }).getAttribute("aria-disabled")).toBe("true");
		await page.getByRole("textbox", { name: "Keyword", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save", exact: true }).waitFor({ state: "hidden" });
		release.resolve();
		await page.getByText("Saving changes", { exact: true }).waitFor({ state: "hidden" });
		expect(writes).toBe(1);
		await page.getByRole("button", { name: "Cancel tagging", exact: true }).click();
		expect(await page.getByRole("button", { name: "Tag object", exact: true }).first().isEnabled()).toBe(true);
		expect(await page.getByRole("button", { name: "Tag object", exact: true }).first().evaluate((element: Element) => getComputedStyle(element).color)).toBe("rgb(28, 33, 39)");
		expect(await page.getByRole("button", { name: "Delete annotation", exact: true }).first().isEnabled()).toBe(true);
	} finally {
		release.resolve();
		await page.unroute(pattern);
	}
});

test("retains the reader on failed save and delete and recovers on retry", async () => {
	await page.locator(".gx-br-result").filter({ hasText: "Quarterly supplier review" }).first().click();
	const title = await page.locator(".gx-br-objtitle").innerText();
	let saves = 0;
	let deletes = 0;
	let deletedUrl = "";
	const pattern = "**/gotham/api/v1/documents/*";
	await page.route(pattern, async (route) => {
		const method = route.request().method();
		if (method === "PUT" && ++saves === 1) return route.fulfill({ status: 503, json: {} });
		if (method === "DELETE") {
			deletes += 1;
			deletedUrl = route.request().url();
			if (deletes === 1) return route.fulfill({ status: 503, json: {} });
		}
		return route.continue();
	});
	const action = async (name: string) => {
		await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name, exact: true }).click();
	};
	try {
		await action("Save");
		await page.getByRole("alert").getByText("Could not save the document. Try Save again.").waitFor();
		expect(await page.locator(".gx-br-objtitle").innerText()).toBe(title);
		await page.locator(".gx-br-result").filter({ hasText: "Field visit notes" }).first().click();
		expect(await page.getByRole("alert").count()).toBe(0);
		await page.locator(".gx-br-result").filter({ hasText: "Quarterly supplier review" }).first().click();
		await action("Save");
		await page.getByRole("alert").waitFor({ state: "hidden" });
		await page.getByText("Saving changes", { exact: true }).waitFor({ state: "hidden" });
		expect(saves).toBe(2);
		const confirmation = page.getByRole("dialog", { name: "Delete document" });
		await action("Delete document");
		await confirmation.getByText(`Move ${title} to the trash?`, { exact: true }).waitFor();
		await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
		await confirmation.waitFor({ state: "hidden" });
		expect(deletes).toBe(0);
		await action("Delete document");
		const confirm = confirmation.getByRole("button", { name: "Delete document", exact: true });
		await confirm.click();
		await confirmation.getByRole("alert").getByText("Could not delete the document. Try again.").waitFor();
		expect(await page.locator(".gx-br-objtitle").innerText()).toBe(title);
		await confirm.click();
		await confirmation.waitFor({ state: "hidden" });
		expect(deletes).toBe(2);
		expect(deletedUrl).toContain("/gotham/api/v1/documents/");
		const deleted = await page.request.get(deletedUrl);
		expect(deleted.status()).toBe(404);
	} finally {
		await page.unroute(pattern);
	}
});

test("shows the actual empty library without creating sample documents", async () => {
	let writes = 0;
	const documents = "**/gotham/api/v1/documents";
	const types = "**/api/v2/ontologies/fossantir/objectTypes?*";
	await page.route(documents, (route) => {
		if (route.request().method() === "POST") writes += 1;
		return route.fulfill({ json: { data: [] } });
	});
	await page.route(types, (route) => route.fulfill({ json: { data: [] } }));
	try {
		await page.goto(`${origin}/workspace/browser`);
		await page.getByRole("heading", { name: "No documents", exact: true }).waitFor();
		expect(writes).toBe(0);
		expect(await page.getByText("No documents yet.", { exact: true }).count()).toBe(1);
		await page.locator(".gx-br-view").getByRole("button", { name: "New document", exact: true }).click();
		await page.getByRole("dialog", { name: "New document" }).waitFor();
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
	} finally {
		await page.unroute(documents);
		await page.unroute(types);
	}
});

test("explains an unavailable type picker instead of showing a blank menu", async () => {
	const documents = "**/gotham/api/v1/documents";
	const types = "**/api/v2/ontologies/fossantir/objectTypes?*";
	await page.route(documents, (route) => route.fulfill({ status: 503, json: {} }));
	await page.route(types, (route) => route.fulfill({ status: 503, json: {} }));
	try {
		await page.goto(`${origin}/workspace/browser`);
		await page.getByRole("button", { name: "Retry objects", exact: true }).waitFor();
		await page.getByRole("button", { name: "Pick types", exact: true }).click();
		const unavailable = page.getByRole("menuitem", { name: "Could not load types", exact: true });
		await unavailable.waitFor();
		expect(await unavailable.getAttribute("aria-disabled")).toBe("true");
	} finally {
		await page.unroute(documents);
		await page.unroute(types);
	}
});

test("ignores a stale object-list failure after the Browser reloads", async () => {
	const first = Promise.withResolvers<void>();
	let lists = 0;
	const types = "**/api/v2/ontologies/fossantir/objectTypes?*";
	const objects = "**/api/v2/ontologies/fossantir/objects/raceType?*";
	await page.route(types, (route) => route.fulfill({ json: { data: [{ apiName: "raceType", displayName: "Race type", primaryKey: "id", titleProperty: "title", properties: { id: { dataType: { type: "string" } }, title: { dataType: { type: "string" } } } }] } }));
	await page.route(objects, async (route) => {
		lists += 1;
		if (lists === 1) {
			await first.promise;
			return route.fulfill({ status: 503, json: {} });
		}
		return route.fulfill({ json: { data: [{ __apiName: "raceType", __primaryKey: "new", title: "Current object" }] } });
	});
	try {
		await page.goto(`${origin}/workspace/browser`);
		await page.waitForTimeout(100);
		await page.reload();
		await page.locator(".gx-br-result").filter({ hasText: "Current object" }).waitFor();
		first.resolve();
		await page.waitForTimeout(100);
		expect(await page.getByRole("alert").getByText("Could not load object documents.").count()).toBe(0);
		expect(await page.locator(".gx-br-result").filter({ hasText: "Current object" }).count()).toBe(1);
		expect(lists).toBe(2);
	} finally {
		first.resolve();
		await page.unroute(types);
		await page.unroute(objects);
	}
});

test("keeps subscription retry and recovered actions legible on the light header", async () => {
	const types = "**/api/v2/ontologies/fossantir/objectTypes?*";
	const objects = "**/api/v2/ontologies/fossantir/objects/watchType?*";
	const subscriptions = "**/gotham/api/v1/subscriptions";
	let recovering = false;
	await page.route(types, (route) => route.fulfill({ json: { data: [{ apiName: "watchType", displayName: "Watch type", primaryKey: "id", titleProperty: "title", properties: { id: { dataType: { type: "string" } }, title: { dataType: { type: "string" } } } }] } }));
	await page.route(objects, (route) => route.fulfill({ json: { data: [{ __apiName: "watchType", __primaryKey: "one", title: "Watched object" }] } }));
	await page.route(subscriptions, (route) => route.fulfill(recovering ? { json: { data: [] } } : { status: 503, json: {} }));
	try {
		await page.goto(`${origin}/workspace/browser`);
		await page.locator(".gx-br-result").filter({ hasText: "Watched object" }).click();
		const head = page.locator(".gx-br-objhead");
		const retry = head.getByRole("button", { name: "Retry", exact: true });
		await retry.waitFor();
		expect(await retry.evaluate((element: Element) => getComputedStyle(element).color)).toBe("rgb(28, 33, 39)");
		recovering = true;
		await retry.click();
		const subscribe = head.getByRole("button", { name: "Subscribe to Watch: Watched object", exact: true });
		await subscribe.waitFor({ state: "visible" });
		await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('.gx-br-objhead button[aria-label="Subscribe to Watch: Watched object"]')?.disabled);
		expect(await subscribe.evaluate((element: Element) => getComputedStyle(element).color)).toBe("rgb(28, 33, 39)");
	} finally {
		await page.unroute(types);
		await page.unroute(objects);
		await page.unroute(subscriptions);
	}
});

test("reports object type failure and retries generated documents", async () => {
	let reads = 0;
	const route = "**/api/v2/ontologies/fossantir/objectTypes?*";
	await page.route(route, async (request) => {
		reads += 1;
		if (reads === 1) return request.fulfill({ status: 503, json: {} });
		return request.fulfill({ json: { data: [] } });
	});
	try {
		await page.goto(`${origin}/workspace/browser`);
		await page.getByRole("alert").getByText("Could not load object documents.").waitFor();
		expect(await page.locator(".gx-br-doccard").count()).toBe(1);
		await page.getByRole("button", { name: "Retry objects", exact: true }).click();
		await page.getByRole("alert").getByText("Could not load object documents.").waitFor({ state: "hidden" });
		expect(reads).toBe(2);
	} finally {
		await page.unroute(route);
	}
});

test("distinguishes document load failure from no results and retries", async () => {
	let reads = 0;
	let recovering = false;
	await page.route("**/gotham/api/v1/documents", async (route) => {
		if (route.request().method() !== "GET") return route.continue();
		reads += 1;
		if (!recovering) return route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
		return route.continue();
	});
	await page.route("**/api/v2/ontologies/fossantir/objectTypes?*", (route) => route.fulfill({ contentType: "application/json", body: '{"data":[]}' }));
	await page.goto(`${origin}/workspace/browser`);
	await page.getByRole("heading", { name: "Could not load documents" }).waitFor();
	expect(await page.getByRole("heading", { name: "No documents", exact: true }).count()).toBe(0);
	expect(await page.locator(".gx-br-doccard").count()).toBe(0);
	const failedReads = reads;
	recovering = true;
	await page.locator(".gx-br-view").getByRole("button", { name: "Retry", exact: true }).click();
	await page.locator(".gx-br-doccard").waitFor();
	expect(reads).toBeGreaterThan(failedReads);
	expect(await page.getByRole("heading", { name: "Could not load documents" }).count()).toBe(0);
	await page.unroute("**/gotham/api/v1/documents");
	await page.unroute("**/api/v2/ontologies/fossantir/objectTypes?*");
});
});
