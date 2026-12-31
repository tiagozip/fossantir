import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";

const root = join(import.meta.dir, "../..");
const rows = [
	{ __apiName: "subjects", __primaryKey: "1", __title: "Alpha", name: "Alpha" },
	{ __apiName: "subjects", __primaryKey: "2", __title: "Bravo", name: "Bravo" },
	{ __apiName: "subjects", __primaryKey: "3", __title: "Charlie", name: "Charlie" },
];

let scratch = "";
let server: ReturnType<typeof Bun.serve>;
let browser: Browser;
let failObjects = false;
let noTypes = false;
let failTypes = false;
let failSheet = false;
let failSave = false;
let failNextSave = false;
let saves = 0;
let creates = 0;
let slowSave = false;
let saveDelay = 300;
let saveGate: Promise<void> | undefined;
const holdSaves = () => {
	let release = () => {};
	saveGate = new Promise<void>((resolve) => {
		release = resolve;
	});
	return () => {
		saveGate = undefined;
		release();
	};
};
let twoTypes = false;

beforeAll(async () => {
	scratch = await mkdtemp(join(root, ".sheets-states-"));
	const entry = join(scratch, "entry.tsx");
	await Bun.write(
		entry,
		`import React from ${JSON.stringify(join(root, "node_modules/react/index.js"))}; import {createRoot} from ${JSON.stringify(join(root, "node_modules/react-dom/client.js"))}; import {Sheets} from ${JSON.stringify(join(root, "web/gotham/sheets.tsx"))}; import {saveNextInto} from ${JSON.stringify(join(root, "web/gotham/api.ts"))}; addEventListener("fixture:save-to", event => { saveNextInto(event.detail); dispatchEvent(new CustomEvent("gotham:command", {detail: "save"})); saveNextInto(); }); import ${JSON.stringify(join(root, "web/gotham/gotham.css"))}; createRoot(document.getElementById("root")).render(<Sheets/>);`,
	);
	const built = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	expect(built.success).toBe(true);
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = `${await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await built.outputs.find((output) => output.path.endsWith(".css"))?.text()}`;
	server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) {
				if (failTypes) return new Response("unavailable", { status: 503 });
				if (noTypes) return Response.json({ data: [] });
				if (twoTypes)
					return Response.json({
						data: [
							{ apiName: "subjects", displayName: "Subject", pluralDisplayName: "Subjects", primaryKey: "id", properties: { name: { dataType: { type: "string" } } } },
							{ apiName: "places", displayName: "Place", pluralDisplayName: "Places", primaryKey: "id", properties: { name: { dataType: { type: "string" } } } },
						],
					});
				return Response.json({ data: [{ apiName: "subjects", displayName: "Subject", pluralDisplayName: "Subjects", primaryKey: "id", properties: { name: { dataType: { type: "string" } } } }] });
			}
			if (path.includes("/objects/places")) {
				await Bun.sleep(100);
				return Response.json({ data: [{ __apiName: "places", __primaryKey: "p1", __title: "Harbor", name: "Harbor" }] });
			}
			if (path.includes("/objects/subjects") && twoTypes) {
				await Bun.sleep(700);
				return Response.json({ data: rows });
			}
			if (path.includes("/objects/")) return failObjects ? new Response("{}", { status: 500 }) : Response.json({ data: rows });
			if (path.startsWith("/gotham/api/v1/sheets")) {
				if (request.method === "GET") {
					if (failSheet) return new Response("unavailable", { status: 503 });
					if (path.endsWith("/ri.gotham-artifact.0-0.sheet.t")) return Response.json({ id: "ri.gotham-artifact.0-0.sheet.t", title: "Subjects sheet", objectType: "subjects", statuses: {}, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
					return Response.json({ id: path.endsWith("/sheet-2") ? "sheet-2" : "sheet-1", title: "Saved sheet", objectType: "subjects", statuses: path.endsWith("/sheet-2") ? { "2": "Escalated" } : { "1": "Reviewed" }, updatedBy: "analyst", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
				}
				saves++;
				if (request.method === "POST") creates++;
				const shouldFail = failSave || failNextSave;
				failNextSave = false;
				if (slowSave) await Bun.sleep(saveDelay);
				if (saveGate) await saveGate;
				if (shouldFail) return new Response("forbidden", { status: 403 });
				const body = await request.json();
				return Response.json({ id: "ri.gotham-artifact.0-0.sheet.t", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...body });
			}
			if (path.startsWith("/gotham/api") || path.startsWith("/compass/api")) return Response.json({});
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	server?.stop(true);
	await rm(scratch, { recursive: true, force: true });
});

const open = async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	await page.goto(`http://localhost:${server.port}/workspace/sheets`);
	return page;
};

const foot = (page: Page) => page.locator(".gx-sh-foot .gx-sh-foot-text").first().innerText();

test("queued save captures the chosen folder without leaking it to the next sheet", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-status").first().waitFor();
		const created = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/gotham/api/v1/sheets"));
		await page.evaluate(() => dispatchEvent(new CustomEvent("fixture:save-to", { detail: "ri.compass.main.folder.selected" })));
		expect((await created).postDataJSON().parentRid).toBe("ri.compass.main.folder.selected");
		await page.getByText(/^Saved /).waitFor();
		const next = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/gotham/api/v1/sheets"));
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		expect((await next).postDataJSON().parentRid).toBeUndefined();
	} finally {
		await page.close();
	}
}, 240_000);

test("new command resets a saved sheet and an unsaved view of the same type", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets?sheet=sheet-1&type=subjects`);
		await page.locator(".gx-sh-status").first().getByText("Reviewed").waitFor();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.waitForFunction(() => new URL(location.href).searchParams.get("sheet") === "ri.gotham-artifact.0-0.sheet.t");
		await page.getByRole("textbox", { name: "Filter name" }).fill("Alpha");
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		expect(await page.getByRole("textbox", { name: "Filter name" }).inputValue()).toBe("");
		await page.locator(".gx-sh-table tbody tr").nth(2).waitFor();
		expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(3);
	} finally {
		await page.close();
	}
}, 240_000);

test("a saved sheet does not show a fresh type table while it loads", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	const pending = Promise.withResolvers<void>();
	await page.route("**/gotham/api/v1/sheets/sheet-1", async (route) => {
		await pending.promise;
		await route.continue();
	});
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets?sheet=sheet-1`);
		await page.getByText("Loading sheet").waitFor();
		expect(await page.locator(".gx-sh-table").count()).toBe(0);
		pending.resolve();
		await page.locator(".gx-sh-status").first().waitFor();
		expect(await page.getByText("Loading sheet").count()).toBe(0);
	} finally {
		pending.resolve();
		await page.close();
	}
}, 240_000);

test("a failed saved sheet fetch shows an error and retries the requested sheet", async () => {
	failSheet = true;
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	await page.goto(`http://localhost:${server.port}/workspace/sheets?sheet=sheet-1`);
	await page.getByText("Could not load sheet").waitFor({ timeout: 3000 });
	expect(await page.locator(".gx-sh-table").count()).toBe(0);
	await page.setViewportSize({ width: 320, height: 720 });
	const pane = await page.locator(".gx-sh-main").boundingBox();
	const retry = await page.getByRole("button", { name: "Retry" }).boundingBox();
	expect(pane).not.toBeNull();
	expect(retry).not.toBeNull();
	expect(retry!.x).toBeGreaterThanOrEqual(pane!.x);
	expect(retry!.x + retry!.width).toBeLessThanOrEqual(pane!.x + pane!.width);
	failSheet = false;
	await page.getByRole("button", { name: "Retry" }).press("Enter");
	await page.locator(".gx-sh-status").first().waitFor();
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Filter status", undefined, { timeout: 3000 });
	expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["Reviewed", "New", "New"]);
	await page.close();
}, 240_000);

test("loading and failed saved sheets do not expose or change the underlying rows", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	const before = saves;
	const pending = Promise.withResolvers<void>();
	await page.route("**/gotham/api/v1/sheets/sheet-1", async (route) => {
		await pending.promise;
		await route.fulfill({ status: 503 });
	}, { times: 1 });
	try {
		const objects = page.waitForResponse((response) => response.url().includes("/objects/subjects") && response.ok());
		await page.goto(`http://localhost:${server.port}/workspace/sheets?sheet=sheet-1&type=subjects`);
		await objects;
		await page.getByText("Loading sheet").waitFor();
		await page.keyboard.press("Control+a");
		await page.keyboard.press("2");
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		expect(saves).toBe(before);
		expect(await page.locator(".gx-sh-count").innerText()).toBe("0 rows");
		expect(await page.getByRole("button", { name: "Set status" }).isDisabled()).toBe(true);
		pending.resolve();
		await page.getByText("Could not load sheet").waitFor();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("3");
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		expect(await page.getByRole("button", { name: "Send to map" }).isDisabled()).toBe(true);
		await page.getByRole("button", { name: "Retry" }).click();
		await page.locator(".gx-sh-status").first().waitFor();
		expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["Reviewed", "New", "New"]);
		expect(await page.locator("tr[aria-selected=true]").count()).toBe(0);
		expect(saves).toBe(before);
	} finally {
		pending.resolve();
		await page.close();
	}
}, 240_000);

test("opening another saved sheet of the same type resets the previous sheet's view state", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets?sheet=sheet-1`);
		await page.locator(".gx-sh-status").first().waitFor();
		await page.getByText(/Last triaged by/).waitFor();
		await page.locator(".gx-sh-table tbody tr").first().click();
		await page.getByLabel("Filter title").fill("Alpha");
		await page.getByRole("tab", { name: /Reviewed/ }).click();
		const pending = Promise.withResolvers<void>();
		await page.route("**/gotham/api/v1/sheets/sheet-2", async (route) => {
			await pending.promise;
			await route.continue();
		}, { times: 1 });
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/sheets?sheet=sheet-2");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText("Loading sheet").waitFor();
		expect(await page.getByText(/Last triaged by/).count()).toBe(0);
		pending.resolve();
		await page.getByRole("tab", { name: "Escalated 1" }).waitFor();
		expect(await page.getByRole("tab", { name: /All/ }).getAttribute("aria-selected")).toBe("true");
		expect(await page.getByLabel("Filter title").inputValue()).toBe("");
		expect(await page.locator("tr[aria-selected=true]").count()).toBe(0);
		expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["New", "Escalated", "New"]);
	} finally {
		await page.close();
	}
}, 240_000);

test("a pending save cannot replace a different sheet requested by navigation", async () => {
	const page = await open();
	const write = Promise.withResolvers<void>();
	const read = Promise.withResolvers<void>();
	await page.route("**/gotham/api/v1/sheets", async (route) => {
		await write.promise;
		await route.continue();
	}, { times: 1 });
	await page.route("**/gotham/api/v1/sheets/sheet-2", async (route) => {
		await read.promise;
		await route.continue();
	}, { times: 1 });
	try {
		await page.locator(".gx-sh-status").first().waitFor();
		const started = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/gotham/api/v1/sheets"));
		await page.locator(".gx-sh-status").first().click();
		await page.locator(".bp6-menu").last().getByRole("menuitem", { name: "Reviewed" }).click();
		await started;
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/sheets?sheet=sheet-2");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText("Loading sheet").waitFor();
		const savedResponse = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/gotham/api/v1/sheets"));
		write.resolve();
		await savedResponse;
		read.resolve();
		await page.getByRole("tab", { name: "Escalated 1" }).waitFor({ timeout: 5000 });
		expect(new URL(page.url()).searchParams.get("sheet")).toBe("sheet-2");
		expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["New", "Escalated", "New"]);
	} finally {
		write.resolve();
		read.resolve();
		await page.close();
	}
}, 240_000);

test("a failed saved sheet does not leave an error on a later sheet request", async () => {
	failSheet = true;
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets?sheet=sheet-1`);
		await page.getByText("Could not load sheet").waitFor();
		failSheet = false;
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/sheets?sheet=sheet-2");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("tab", { name: "Escalated 1" }).waitFor({ timeout: 5000 });
		expect(await page.getByText("Could not load sheet").count()).toBe(0);
		expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["New", "Escalated", "New"]);
	} finally {
		failSheet = false;
		await page.close();
	}
}, 240_000);

test("revisiting a failed sheet shows loading while the new request is pending", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	const pending1 = Promise.withResolvers<void>();
	const pending2 = Promise.withResolvers<void>();
	let attempts = 0;
	await page.route("**/gotham/api/v1/sheets/sheet-1", async (route) => {
		attempts++;
		if (attempts === 1) return route.fulfill({ status: 503 });
		await pending1.promise;
		await route.continue();
	});
	await page.route("**/gotham/api/v1/sheets/sheet-2", async (route) => {
		await pending2.promise;
		await route.continue();
	});
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets?sheet=sheet-1`);
		await page.getByText("Could not load sheet").waitFor();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/sheets?sheet=sheet-2");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText("Loading sheet").waitFor();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/sheets?sheet=sheet-1");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText("Loading sheet").waitFor({ timeout: 2000 });
		expect(await page.getByText("Could not load sheet").count()).toBe(0);
		pending1.resolve();
		await page.locator(".gx-sh-status").first().getByText("Reviewed").waitFor();
		expect(attempts).toBe(2);
	} finally {
		pending1.resolve();
		pending2.resolve();
		await page.close();
	}
}, 240_000);

test("navigating back from a saved sheet to an unsaved sheet clears the saved statuses", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets?sheet=sheet-1`);
		await page.getByText(/Last triaged by/).waitFor();
		expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["Reviewed", "New", "New"]);
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/sheets?type=subjects");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.waitForTimeout(300);
		expect(await page.getByText(/Last triaged by/).count()).toBe(0);
		expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["New", "New", "New"]);
	} finally {
		await page.close();
	}
}, 240_000);

test("picking an object type after a saved sheet fails clears the failed sheet", async () => {
	failSheet = true;
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	await page.goto(`http://localhost:${server.port}/workspace/sheets?sheet=sheet-1`);
	await page.getByText("Could not load sheet").waitFor({ timeout: 3000 });
	await page.locator(".gx-sh-type").first().click();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	expect(page.url()).not.toContain("sheet=sheet-1");
	expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["New", "New", "New"]);
	failSheet = false;
	await page.close();
}, 240_000);

test("retry that recovers into an empty object type does not leave focus on the body", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	let attempts = 0;
	await page.route((url) => url.pathname.includes("/objects/subjects"), async (route) => {
		attempts++;
		await route.fulfill({ status: attempts === 1 ? 503 : 200, contentType: "application/json", body: JSON.stringify({ data: [] }) });
	});
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets`);
		await page.getByText("Could not load objects").waitFor();
		await page.getByRole("button", { name: "Try again" }).press("Enter");
		await page.getByText("No objects", { exact: true }).waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab", undefined, { timeout: 3000 });
		expect(await page.getByRole("tab", { name: /^All/ }).evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("an object type with no objects shows the empty state instead of an error or table", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	await page.route((url) => url.pathname.includes("/objects/subjects"), (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [] }) }));
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets`);
		await page.getByRole("heading", { name: "No objects" }).waitFor();
		expect(await page.locator(".gx-sh-table").count()).toBe(0);
		expect(await page.getByText("Could not load objects").count()).toBe(0);
		expect(await page.locator(".gx-sh-count").innerText()).toBe("0 rows");
	} finally {
		await page.close();
	}
}, 240_000);

test("a failed object fetch shows an error with a working retry", async () => {
	failObjects = true;
	const page = await open();
	await page.getByText("Could not load objects").waitFor();
	const retry = page.getByRole("button", { name: "Try again" });
	await retry.focus();
	await page.keyboard.press("Enter");
	await page.getByText("Could not load objects").waitFor();
	await page.waitForFunction(() => document.activeElement?.textContent === "Try again", undefined, { timeout: 3000 });
	expect(await retry.evaluate((node) => node === document.activeElement)).toBe(true);
	failObjects = false;
	await page.keyboard.press("Enter");
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(3);
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Filter status", undefined, { timeout: 3000 });
	await page.close();
}, 240_000);

test("retry recovery preserves deliberate focus on the object type sidebar", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	const pending = Promise.withResolvers<void>();
	let attempts = 0;
	await page.route((url) => url.pathname.includes("/objects/subjects"), async (route) => {
		attempts++;
		if (attempts === 1) return route.fulfill({ status: 503 });
		await pending.promise;
		await route.continue();
	});
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets`);
		await page.getByText("Could not load objects").waitFor();
		await page.getByRole("button", { name: "Try again" }).press("Enter");
		await page.getByText("Loading objects").waitFor();
		const type = page.locator(".gx-sh-type").first();
		await type.focus();
		pending.resolve();
		await page.locator(".gx-sh-status").first().waitFor();
		expect(await type.evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		pending.resolve();
		await page.close();
	}
}, 240_000);

test("filters that hide every row offer to clear them", async () => {
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	const input = page.getByLabel("Filter title");
	await input.click();
	await page.keyboard.type("zz");
	await page.getByText("No rows match").waitFor();
	await page.keyboard.type("z");
	expect(await input.evaluate((el) => el === document.activeElement)).toBe(true);
	expect(await input.inputValue()).toBe("zzz");
	await page.keyboard.press("Backspace");
	await page.keyboard.press("Backspace");
	await page.keyboard.press("Backspace");
	expect(await page.locator(".gx-sh-table tbody tr:not(.gx-sh-nomatch)").count()).toBe(3);
	await page.keyboard.type("zzz");
	await page.getByText("No rows match").waitFor();
	const clear = page.locator(".bp6-non-ideal-state").getByRole("button", { name: "Clear filters" });
	await clear.focus();
	await page.keyboard.press("Enter");
	expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(3);
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Filter status");
	expect(await page.getByLabel("Filter status").evaluate((element) => element === document.activeElement)).toBe(true);
	await page.close();
}, 240_000);

test("the no-match message and clear action stay inside the visible table pane", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-table tbody tr").first().waitFor();
		await page.getByLabel("Filter title").fill("zzzz");
		await page.getByText("No rows match").waitFor();
		for (const width of [1280, 480, 320]) {
			await page.setViewportSize({ width, height: 720 });
			const pane = await page.locator(".gx-sh-wrap").boundingBox();
			const state = page.locator(".gx-sh-nomatch .bp6-non-ideal-state");
			const action = await state.getByRole("button", { name: "Clear filters" }).boundingBox();
			expect(pane).not.toBeNull();
			expect(action).not.toBeNull();
			expect(action!.x).toBeGreaterThanOrEqual(pane!.x);
			expect(action!.x + action!.width).toBeLessThanOrEqual(pane!.x + pane!.width);
		}
		await page.setViewportSize({ width: 320, height: 720 });
		await page.locator(".gx-sh-nomatch").getByRole("button", { name: "Clear filters" }).click();
		expect(await page.locator(".gx-sh-table tbody tr:not(.gx-sh-nomatch)").count()).toBe(3);
	} finally {
		await page.close();
	}
}, 240_000);

test("selection follows the visible rows and the menu marks the current status", async () => {
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	expect(await foot(page)).toBe("Select rows to triage them or send them to another app");
	await page.getByLabel("Select all").check({ force: true });
	expect(await foot(page)).toBe("3 of 3 rows selected");
	await page.getByLabel("Filter title").fill("Alpha");
	expect(await foot(page)).toBe("1 of 1 rows selected, 2 hidden");
	await page.getByRole("button", { name: "Set status" }).click();
	await page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)").locator(".bp6-menu-item.bp6-active").waitFor();
	await page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)").locator(".bp6-menu-item.bp6-active").focus();
	await page.waitForFunction(() => !!document.activeElement?.closest(".bp6-portal"));
	await page.keyboard.press("Escape");
	await page.waitForFunction(() => document.activeElement?.textContent?.includes("Set status"));
	await page.getByRole("button", { name: "Set status" }).click();
	expect(await page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)").locator(".bp6-menu-item.bp6-active").count()).toBe(1);
	expect(await page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)").locator(".bp6-menu-item.bp6-active").innerText()).toContain("New");
	await page.locator(".bp6-menu-item", { hasText: "Escalated" }).click();
	await page.getByText(/^Saved /).waitFor();
	await page.getByLabel("Filter title").fill("");
	await page.waitForFunction(() => document.querySelectorAll(".gx-sh-status").length === 3);
	expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["Escalated", "New", "New"]);

	await page.locator(".gx-sh-status").first().click();
	await page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)").locator(".bp6-menu-item.bp6-active", { hasText: "Escalated" }).waitFor();
	expect(await page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)").locator(".bp6-menu-item.bp6-active").count()).toBe(1);
	expect(await page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)").locator(".bp6-menu-item.bp6-active").innerText()).toContain("Escalated");
	await page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)").locator(".bp6-menu-item.bp6-active").focus();
	await page.waitForFunction(() => !!document.activeElement?.closest(".bp6-portal"));
	await page.keyboard.press("Escape");
	await page.waitForFunction(() => document.activeElement?.classList.contains("gx-sh-status"));
	await page.locator(".gx-sh-status").first().click();
	await page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)").waitFor();
	await page.getByLabel("Filter title").click();
	await page.locator(".bp6-portal .bp6-menu").waitFor({ state: "hidden" });
	expect(await page.getByLabel("Filter title").evaluate((node) => node === document.activeElement)).toBe(true);
	await page.locator(".gx-sh-table tbody tr").first().click({ button: "right" });
	await page.locator(".gx-sh-context-menu").waitFor();
	expect(await page.locator(".gx-sh-context-menu .bp6-menu-item.bp6-active").count()).toBe(0);
	await page.keyboard.press("Escape");
	await page.locator(".gx-sh-table tbody tr").first().locator("td").last().click();
	await page.locator(".gx-sh-table tbody tr").first().click({ button: "right" });
	await page.locator(".gx-sh-context-menu .bp6-menu-item.bp6-active", { hasText: "Escalated" }).waitFor();
	expect(await page.locator(".gx-sh-context-menu .bp6-menu-item.bp6-active").count()).toBe(1);
	expect(await page.locator(".gx-sh-context-menu .bp6-menu-item.bp6-active").innerText()).toContain("Escalated");
	await page.close();
}, 240_000);

test("row and bulk status menus support keyboard traversal and activation", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-status").first().waitFor();
		await page.getByLabel("Select Alpha").locator("xpath=parent::label").click();
		for (const trigger of [page.locator(".gx-sh-status").first(), page.getByRole("button", { name: "Set status" })]) {
			await trigger.focus();
			await page.keyboard.press("Enter");
			const menu = page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)");
			await menu.waitFor();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem", undefined, { timeout: 3000 });
			expect(await menu.getByRole("menuitem", { name: "New" }).evaluate((node) => node === document.activeElement)).toBe(true);
			await page.keyboard.press("ArrowDown");
			expect(await menu.getByRole("menuitem", { name: "Reviewed" }).evaluate((node) => node === document.activeElement)).toBe(true);
			await page.keyboard.press("End");
			expect(await menu.getByRole("menuitem", { name: "Dismissed" }).evaluate((node) => node === document.activeElement)).toBe(true);
			await page.keyboard.press("ArrowDown");
			expect(await menu.getByRole("menuitem", { name: "New" }).evaluate((node) => node === document.activeElement)).toBe(true);
			await page.keyboard.press("ArrowUp");
			expect(await menu.getByRole("menuitem", { name: "Dismissed" }).evaluate((node) => node === document.activeElement)).toBe(true);
			await page.keyboard.press("Home");
			expect(await menu.getByRole("menuitem", { name: "New" }).evaluate((node) => node === document.activeElement)).toBe(true);
			await page.keyboard.press("ArrowDown");
			await page.keyboard.press("Enter");
			await menu.waitFor({ state: "hidden" });
			await page.getByText(/^Saved /).waitFor();
			expect(await page.locator(".gx-sh-status").first().innerText()).toBe("Reviewed");
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("a status shortcut keeps focus when it removes the focused row", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-status").first().waitFor();
		const tab = page.getByRole("tab", { name: /^New/ });
		await tab.click();
		await page.locator(".gx-sh-table tbody td").last().click();
		await page.keyboard.press("ArrowUp");
		const focused = page.locator(".gx-sh-table tbody tr:focus");
		await focused.waitFor();
		await page.keyboard.press("2");
		await page.waitForFunction(() => document.querySelectorAll(".gx-sh-status").length === 2);
		expect(await tab.evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("status changes on a filtered tab retain keyboard focus", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-status").first().waitFor();
		await page.getByRole("tab", { name: /^New/ }).click();
		for (const remaining of [2, 1, 0]) {
			await page.locator(".gx-sh-status").first().click();
			await page.getByRole("menuitem", { name: "Reviewed" }).focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction((count) => document.querySelectorAll(".gx-sh-status").length === count, remaining);
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab", undefined, { timeout: 3000 });
			expect(await page.getByRole("tab", { name: /^New/ }).evaluate((node) => document.activeElement === node)).toBe(true);
		}
		await page.getByRole("tab", { name: /^Reviewed/ }).click();
		await page.getByLabel("Select all", { exact: true }).locator("xpath=parent::label").click();
		await page.getByRole("button", { name: "Set status" }).click();
		await page.getByRole("menuitem", { name: "Dismissed" }).focus();
		await page.keyboard.press("Enter");
		await page.getByText("No reviewed rows").waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab", undefined, { timeout: 3000 });
		expect(await page.getByRole("tab", { name: /^Reviewed/ }).evaluate((node) => node === document.activeElement)).toBe(true);
		await page.getByRole("tab", { name: /^All/ }).click();
		await page.getByLabel("Filter status").fill("dismissed");
		await page.locator(".gx-sh-status").first().click();
		const newItem = page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)").getByRole("menuitem", { name: "New" });
		await newItem.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gx-sh-status").length === 2);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Filter status", undefined, { timeout: 3000 });
		expect(await page.getByLabel("Filter status").evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("immediate tab after escape stays out of closing status menus", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-status").first().waitFor();
		await page.getByLabel("Select Alpha").locator("xpath=parent::label").click();
		for (const trigger of [page.locator(".gx-sh-status").first(), page.getByRole("button", { name: "Set status" })]) {
			for (const key of ["Tab", "Shift+Tab"]) {
				await trigger.click();
				const item = page.getByRole("menuitem", { name: "Reviewed" });
				await item.focus();
				await page.keyboard.press("Escape");
				await page.keyboard.press(key);
				expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover")))).toBe(false);
				await item.waitFor({ state: "hidden" });
			}
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("reduced-motion status menu exit keeps tab out of its closing popover", async () => {
	const page = await open();
	try {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.locator(".gx-sh-status").first().waitFor();
		await page.getByLabel("Select Alpha").locator("xpath=parent::label").click();
		for (const trigger of [page.locator(".gx-sh-status").first(), page.getByRole("button", { name: "Set status" })]) {
			await trigger.click();
			const item = page.getByRole("menuitem", { name: "Reviewed" });
			await item.focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".bp6-popover")))).toBe(false);
			await item.waitFor({ state: "hidden" });
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("a failed save rolls the status back and says why", async () => {
	failSave = true;
	const before = saves;
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	await page.locator(".gx-sh-status").nth(1).click();
	await page.locator(".bp6-menu-item", { hasText: "Dismissed" }).click();
	await page.getByRole("alert").waitFor();
	expect(await page.getByRole("alert").innerText()).toStartWith("Could not save:");
	expect(await page.locator(".gx-sh-status").nth(1).innerText()).toBe("New");
	expect(saves).toBeGreaterThan(before);
	failSave = false;
	await page.close();
}, 240_000);

test("an ontology with no object types says so in both panes", async () => {
	noTypes = true;
	const page = await open();
	await page.locator(".gx-sh-side-empty").waitFor();
	expect(await page.locator(".gx-sh-side-empty").innerText()).toBe("No object types");
	expect(await page.locator(".gx-sh-main .bp6-non-ideal-state h4").innerText()).toBe("No object types");
	noTypes = false;
	await page.close();
}, 240_000);

test("retry that recovers into an empty ontology retains keyboard focus", async () => {
	failTypes = true;
	const page = await open();
	try {
		await page.getByText("Could not load object types").waitFor();
		noTypes = true;
		failTypes = false;
		await page.getByRole("button", { name: "Try again" }).press("Enter");
		await page.getByText("No object types", { exact: true }).last().waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab", undefined, { timeout: 3000 });
		expect(await page.getByRole("tab", { name: /^All/ }).evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		failTypes = false;
		noTypes = false;
		await page.close();
	}
}, 240_000);

test("a failed object type request offers retry instead of reporting an empty ontology", async () => {
	failTypes = true;
	const page = await open();
	await page.getByText("Could not load object types").waitFor({ timeout: 3000 });
	expect(await page.getByText("No object types").count()).toBe(0);
	failTypes = false;
	await page.getByRole("button", { name: "Try again" }).press("Enter");
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Filter status", undefined, { timeout: 3000 });
	expect(await page.locator(".gx-sh-type").count()).toBe(1);
	expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(3);
	await page.close();
}, 240_000);

test("type failure takes precedence over object failure and both retries recover", async () => {
	failTypes = true;
	failObjects = true;
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	await page.goto(`http://localhost:${server.port}/workspace/sheets?type=subjects`);
	await page.getByText("Could not load object types").waitFor();
	expect(await page.getByText("Could not load objects", { exact: true }).count()).toBe(0);
	expect(await page.getByRole("button", { name: "New sheet" }).count()).toBe(0);
	failTypes = false;
	await page.getByRole("button", { name: "Try again" }).click();
	await page.getByText("Could not load objects", { exact: true }).waitFor();
	expect(await page.getByRole("button", { name: "New sheet" }).count()).toBe(1);
	failObjects = false;
	await page.getByRole("button", { name: "Try again" }).click();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(3);
	await page.close();
}, 240_000);

test("the object type sidebar shows a spinner while the types load", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	const pending = Promise.withResolvers<void>();
	await page.route((url) => url.pathname.endsWith("/objectTypes"), async (route) => {
		await pending.promise;
		await route.continue();
	});
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets`);
		await page.locator(".gx-sh-types .bp6-spinner").waitFor();
		pending.resolve();
		await page.locator(".gx-sh-type").first().waitFor();
		expect(await page.locator(".gx-sh-types .bp6-spinner").count()).toBe(0);
	} finally {
		pending.resolve();
		await page.close();
	}
}, 240_000);

test("an empty status tab offers to show every row again", async () => {
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	await page.locator(".gx-sh-tabs .bp6-tab", { hasText: "Escalated" }).click();
	await page.getByText("No escalated rows").waitFor();
	const showAll = page.locator(".bp6-non-ideal-state").getByRole("button", { name: "Show all rows" });
	await showAll.focus();
	await page.keyboard.press("Enter");
	expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(3);
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Filter status");
	expect(await page.getByLabel("Filter status").evaluate((element) => element === document.activeElement)).toBe(true);
	await page.close();
}, 240_000);

test("the empty status action stays reachable at narrow widths", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-table tbody tr").first().waitFor();
		await page.locator(".gx-sh-tabs .bp6-tab", { hasText: "Escalated" }).click();
		await page.getByText("No escalated rows").waitFor();
		for (const width of [1280, 480, 320]) {
			await page.setViewportSize({ width, height: 720 });
			const pane = await page.locator(".gx-sh-main").boundingBox();
			const action = await page.getByRole("button", { name: "Show all rows" }).boundingBox();
			expect(pane).not.toBeNull();
			expect(action).not.toBeNull();
			expect(action!.x).toBeGreaterThanOrEqual(pane!.x);
			expect(action!.x + action!.width).toBeLessThanOrEqual(pane!.x + pane!.width);
		}
		await page.getByRole("button", { name: "Show all rows" }).click();
		expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(3);
	} finally {
		await page.close();
	}
}, 240_000);

test("the disabled bulk action explains itself and property cells carry their value", async () => {
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	await page.getByRole("button", { name: "Set status" }).hover({ force: true });
	await page.locator(".bp6-tooltip").waitFor();
	expect(await page.locator(".bp6-tooltip").innerText()).toBe("Select rows to set their status");
	expect(await page.locator(".gx-sh-table tbody tr").first().locator("td").last().getAttribute("title")).toBe("Alpha");
	await page.close();
}, 240_000);

test("active object type remains identifiable in forced colors", async () => {
	twoTypes = true;
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, forcedColors: "active" });
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets`);
		const subjects = page.locator(".gx-sh-type").nth(0);
		const places = page.locator(".gx-sh-type").nth(1);
		await page.locator(".gx-sh-table tbody tr").first().waitFor();
		await page.getByLabel("Filter title").focus();
		const outline = (node: typeof subjects) =>
			node.evaluate((el) => {
				const styles = getComputedStyle(el);
				return { style: styles.outlineStyle, width: styles.outlineWidth };
			});
		expect(await subjects.getAttribute("aria-current")).toBe("true");
		expect(await places.getAttribute("aria-current")).toBeNull();
		expect((await outline(subjects)).style).not.toBe("none");
		expect((await outline(places)).style).toBe("none");
		await places.click();
		await page.getByRole("button", { name: "Harbor" }).waitFor();
		await page.getByLabel("Filter title").focus();
		expect(await subjects.getAttribute("aria-current")).toBeNull();
		expect(await places.getAttribute("aria-current")).toBe("true");
		expect((await outline(places)).style).not.toBe("none");
		expect((await outline(subjects)).style).toBe("none");
	} finally {
		twoTypes = false;
		await page.close();
	}
}, 240_000);

test("active status tab remains identifiable in forced colors", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, forcedColors: "active" });
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets`);
		const all = page.getByRole("tab", { name: /^All/ });
		const reviewed = page.getByRole("tab", { name: /^Reviewed/ });
		await all.waitFor();
		await page.getByLabel("Filter title").focus();
		const style = (node: typeof all) => node.evaluate((el) => {
			const styles = getComputedStyle(el);
			return { background: styles.backgroundColor, color: styles.color, border: styles.borderColor, outline: styles.outlineStyle };
		});
		expect(await all.getAttribute("aria-selected")).toBe("true");
		expect(await reviewed.getAttribute("aria-selected")).toBe("false");
		expect(await style(all)).not.toEqual(await style(reviewed));
		await reviewed.click();
		await page.getByRole("button", { name: "Show all rows" }).focus();
		expect(await all.getAttribute("aria-selected")).toBe("false");
		expect(await reviewed.getAttribute("aria-selected")).toBe("true");
		expect(await style(reviewed)).not.toEqual(await style(all));
	} finally {
		await page.close();
	}
}, 240_000);

test("active filters remain identifiable in forced colors", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, forcedColors: "active" });
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets`);
		const title = page.getByLabel("Filter title");
		const status = page.getByLabel("Filter status");
		await title.fill("Alpha");
		await page.getByRole("button", { name: "Clear filters" }).focus();
		const style = (input: typeof title) => input.evaluate((node) => ({ boxShadow: getComputedStyle(node).boxShadow, outline: getComputedStyle(node).outlineStyle, width: getComputedStyle(node).outlineWidth, border: getComputedStyle(node).borderColor }));
		const filtered = await style(title);
		expect(filtered).not.toEqual(await style(status));
		await title.focus();
		expect(await style(title)).not.toEqual(filtered);
	} finally {
		await page.close();
	}
}, 240_000);

test("selected and keyboard-focused rows remain visible in forced colors", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, forcedColors: "active" });
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets`);
		const first = page.locator('.gx-sh-table tbody tr[data-pk="1"]');
		const second = page.locator('.gx-sh-table tbody tr[data-pk="2"]');
		await first.waitFor();
		await page.locator('.gx-sh-table tbody tr[data-pk="1"] .bp6-control-indicator').click();
		await page.mouse.move(0, 0);
		const colors = await page.evaluate(() => ({
			selected: getComputedStyle(document.querySelector('tr[data-pk="1"] td')!).backgroundColor,
			plain: getComputedStyle(document.querySelector('tr[data-pk="2"] td')!).backgroundColor,
		}));
		expect(colors.selected).not.toBe(colors.plain);
		await second.focus();
		await page.keyboard.press("ArrowDown");
		const focusedRow = page.locator('.gx-sh-table tbody tr[data-pk="3"]');
		expect(await focusedRow.evaluate((node) => node === document.activeElement && node.classList.contains("gx-sh-focus"))).toBe(true);
		const focusedCell = focusedRow.locator("td").first();
		const outline = await focusedCell.evaluate((node) => ({ style: getComputedStyle(node).outlineStyle, width: getComputedStyle(node).outlineWidth }));
		expect(outline.style).not.toBe("none");
		expect(outline.width).not.toBe("0px");
	} finally {
		await page.close();
	}
}, 240_000);

test("the disabled status tooltip closes when row selection enables the action", async () => {
	const page = await open();
	try {
		const action = page.getByRole("button", { name: "Set status" });
		await page.locator(".gx-sh-table tbody tr").first().waitFor();
		await action.hover({ force: true });
		const tooltip = page.locator(".bp6-tooltip");
		await tooltip.waitFor();
		await page.locator('.gx-sh-table tbody tr[data-pk="1"] .bp6-control-indicator').evaluate((node: HTMLElement) => node.click());
		await tooltip.waitFor({ state: "hidden", timeout: 3000 });
		expect(await action.isEnabled()).toBe(true);
		await action.hover();
		await page.waitForTimeout(500);
		expect(await tooltip.count()).toBe(0);
		await page.locator('.gx-sh-table tbody tr[data-pk="1"] .bp6-control-indicator').evaluate((node: HTMLElement) => node.click());
		await page.mouse.move(0, 0);
		await action.hover({ force: true });
		await tooltip.waitFor({ state: "visible", timeout: 5000 });
		expect(await action.isDisabled()).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("the sorted column and a filled filter stand out from the rest", async () => {
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	const plain = await page.locator(".gx-sh-sort").first().evaluate((el) => getComputedStyle(el).color);
	await page.locator(".gx-sh-sort").nth(1).click();
	const sorted = await page.locator(".gx-sh-sorted").evaluate((el) => getComputedStyle(el).color);
	expect(sorted).not.toBe(plain);
	const header = page.locator(".gx-sh-sort").nth(1).locator("xpath=ancestor::th");
	expect(await header.getAttribute("aria-sort")).toBe("ascending");
	await page.locator(".gx-sh-sort").nth(1).click();
	expect(await header.getAttribute("aria-sort")).toBe("descending");
	await page.locator(".gx-sh-sort").nth(1).click();
	expect(await header.getAttribute("aria-sort")).toBeNull();
	await page.getByLabel("Filter title").fill("Al");
	expect(await page.locator(".gx-sh-filtered .bp6-input").evaluate((el) => getComputedStyle(el).boxShadow)).toContain("inset");
	await page.close();
}, 240_000);

test("hovering a row and a selected row tints them differently", async () => {
	const page = await open();
	const row = page.locator(".gx-sh-table tbody tr").first();
	await row.waitFor();
	const cell = row.locator("td").nth(2);
	const resting = await cell.evaluate((el) => getComputedStyle(el).backgroundColor);
	await row.hover();
	const hovered = await cell.evaluate((el) => getComputedStyle(el).backgroundColor);
	expect(hovered).not.toBe(resting);
	await row.locator("input[type=checkbox]").check({ force: true });
	await row.hover();
	const selectedHover = await cell.evaluate((el) => getComputedStyle(el).backgroundColor);
	expect(selectedHover).not.toBe(hovered);
	await page.close();
}, 240_000);

test("two quick status changes save into one sheet", async () => {
	slowSave = true;
	const before = creates;
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	const releaseSaves = holdSaves();
	await page.locator(".gx-sh-status").nth(0).click();
	await page.locator(".bp6-menu-item", { hasText: "Reviewed" }).click();
	await page.locator(".gx-sh-status").nth(1).click();
	await page.locator(".bp6-menu").last().locator(".bp6-menu-item", { hasText: "Dismissed" }).click();
	releaseSaves();
	await page.getByText(/^Saved /).waitFor();
	await page.waitForTimeout(900);
	expect(creates - before).toBe(1);
	expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["Reviewed", "Dismissed", "New"]);
	slowSave = false;
	await page.close();
}, 240_000);

test("a pending save replaces the previous saved message", async () => {
	const page = await open();
	try {
		const saveStatus = async (status: string) => {
			await page.locator(".gx-sh-status").first().click();
			await page.locator(".bp6-menu").last().getByRole("menuitem", { name: status }).click();
		};
		await saveStatus("Reviewed");
		const saved = page.getByText(/^Saved /);
		await saved.waitFor();
		expect(await saved.getAttribute("role")).toBe("status");
		slowSave = true;
		saveDelay = 1500;
		const releaseSaves = holdSaves();
		await saveStatus("Dismissed");
		await page.locator(".gx-sh-head .bp6-spinner").waitFor();
		expect(await page.locator(".gx-sh-head .bp6-spinner").getAttribute("aria-label")).toBe("Saving sheet");
		expect(await saved.count()).toBe(0);
		releaseSaves();
		await saved.waitFor();
		expect(await page.locator(".gx-sh-head .bp6-spinner").count()).toBe(0);
	} finally {
		slowSave = false;
		saveDelay = 300;
		await page.close();
	}
}, 240_000);

test("a later successful save supersedes an earlier failed save", async () => {
	slowSave = true;
	saveDelay = 1500;
	failNextSave = true;
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	const releaseSaves = holdSaves();
	await page.locator(".gx-sh-status").nth(0).click();
	await page.locator(".bp6-menu").last().getByRole("menuitem", { name: "Reviewed" }).click();
	await page.locator(".gx-sh-status").nth(1).click();
	await page.locator(".bp6-menu").last().getByRole("menuitem", { name: "Dismissed" }).click();
	expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["Reviewed", "Dismissed", "New"]);
	releaseSaves();
	await page.getByText(/^Saved /).waitFor({ timeout: 30_000 });
	expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["Reviewed", "Dismissed", "New"]);
	expect(await page.getByRole("alert").count()).toBe(0);
	slowSave = false;
	saveDelay = 300;
	await page.close();
}, 240_000);

test("consecutive failed saves restore the last persisted state", async () => {
	slowSave = true;
	saveDelay = 1500;
	failSave = true;
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	const releaseSaves = holdSaves();
	await page.locator(".gx-sh-status").nth(0).click();
	await page.locator(".bp6-menu").last().getByRole("menuitem", { name: "Reviewed" }).click();
	await page.locator(".gx-sh-status").nth(1).click();
	await page.locator(".bp6-menu").last().getByRole("menuitem", { name: "Dismissed" }).click();
	expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["Reviewed", "Dismissed", "New"]);
	releaseSaves();
	await page.getByRole("alert").waitFor({ timeout: 30_000 });
	expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["New", "New", "New"]);
	failSave = false;
	slowSave = false;
	saveDelay = 300;
	await page.close();
}, 240_000);

test("a failed queued save restores the preceding successful save", async () => {
	slowSave = true;
	saveDelay = 1500;
	const before = saves;
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	await page.locator(".gx-sh-status").nth(0).click();
	const started = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/gotham/api/v1/sheets"));
	await page.locator(".bp6-menu").last().getByRole("menuitem", { name: "Reviewed" }).click();
	await started;
	await page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/gotham/api/v1/sheets") && response.ok());
	expect(saves).toBe(before + 1);
	failNextSave = true;
	const releaseSaves = holdSaves();
	await page.locator(".gx-sh-status").nth(1).click();
	await page.locator(".bp6-menu").last().getByRole("menuitem", { name: "Dismissed" }).click();
	expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["Reviewed", "Dismissed", "New"]);
	releaseSaves();
	await page.getByRole("alert").waitFor({ timeout: 30_000 });
	expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["Reviewed", "New", "New"]);
	slowSave = false;
	saveDelay = 300;
	await page.close();
}, 240_000);

test("switching object type while a save is pending keeps the new sheet separate", async () => {
	twoTypes = true;
	slowSave = true;
	saveDelay = 1500;
	const before = creates;
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	await page.locator(".gx-sh-status").first().click();
	await page.locator(".bp6-menu").last().getByRole("menuitem", { name: "Reviewed" }).click();
	await page.locator(".gx-sh-type").nth(1).click();
	await page.getByRole("button", { name: "Harbor" }).waitFor();
	await page.waitForTimeout(2000);
	expect(await page.locator(".gx-sh-status").allInnerTexts()).toEqual(["New"]);
	expect(await page.getByText(/^Saved /).count()).toBe(0);
	await page.locator(".gx-sh-status").first().click();
	await page.locator(".bp6-menu").last().getByRole("menuitem", { name: "Dismissed" }).click();
	await page.getByText(/^Saved /).waitFor({ timeout: 5000 });
	expect(creates - before).toBe(2);
	twoTypes = false;
	slowSave = false;
	saveDelay = 300;
	await page.close();
}, 240_000);

test("a slow response for the previous object type never replaces the current table", async () => {
	twoTypes = true;
	const page = await open();
	await page.locator(".gx-sh-type").nth(1).waitFor();
	await page.locator(".gx-sh-type").nth(1).click();
	await page.getByRole("button", { name: "Harbor" }).waitFor();
	await page.waitForTimeout(1000);
	expect(await page.locator(".gx-sh-table tbody tr").count()).toBe(1);
	expect(await page.getByRole("button", { name: "Harbor" }).count()).toBe(1);
	twoTypes = false;
	await page.close();
}, 240_000);

test("a blocked clipboard says so instead of claiming a copy", async () => {
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	await page.evaluate(() => {
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } });
	});
	await page.locator(".gx-sh-table tbody tr").first().locator("td").last().click();
	await page.locator(".gx-sh-checked").first().waitFor();
	await page.keyboard.press("Control+c");
	await page.getByText("Could not copy: clipboard blocked").waitFor();
	await page.close();
}, 240_000);

test("a delayed copy result does not change a newly selected type", async () => {
	twoTypes = true;
	const page = await open();
	try {
		await page.locator(".gx-sh-table tbody tr").first().waitFor();
		await page.evaluate(() => {
			Object.defineProperty(navigator, "clipboard", {
				configurable: true,
				value: { writeText: () => new Promise<void>((resolve) => ((window as unknown as { releaseCopy: () => void }).releaseCopy = resolve)) },
			});
		});
		await page.locator(".gx-sh-table tbody tr").first().locator("td").last().click();
		await page.keyboard.press("Control+c");
		await page.locator(".gx-sh-type").nth(1).click();
		await page.getByRole("button", { name: "Harbor" }).waitFor();
		await page.evaluate(() => (window as unknown as { releaseCopy: () => void }).releaseCopy());
		await page.waitForTimeout(300);
		expect(await page.getByText(/^Copied /).count()).toBe(0);
	} finally {
		twoTypes = false;
		await page.close();
	}
}, 240_000);

test("an older clipboard completion cannot replace newer save feedback", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-status").first().waitFor();
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => new Promise<void>((resolve) => ((window as unknown as { releaseCopy: () => void }).releaseCopy = resolve)) } }));
		await page.locator(".gx-sh-table tbody tr").first().locator("td").last().click();
		await page.keyboard.press("Control+c");
		await page.locator(".gx-sh-status").first().click();
		await page.locator(".bp6-menu").last().getByRole("menuitem", { name: "Reviewed" }).click();
		await page.getByText(/^Saved /).waitFor();
		await page.evaluate(() => (window as unknown as { releaseCopy: () => void }).releaseCopy());
		await page.waitForTimeout(200);
		expect(await page.getByText(/^Saved /).count()).toBe(1);
		expect(await page.getByText(/^Copied /).count()).toBe(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("a later copy clears a stale save failure", async () => {
	failSave = true;
	const page = await open();
	await page.locator(".gx-sh-table tbody tr").first().waitFor();
	await page.locator(".gx-sh-status").first().click();
	await page.locator(".bp6-menu").last().locator(".bp6-menu-item", { hasText: "Reviewed" }).click();
	await page.getByRole("alert").waitFor();
	failSave = false;
	await page.evaluate(() => {
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.resolve() } });
	});
	await page.locator(".gx-sh-table tbody tr").first().locator("td").last().click();
	await page.locator(".gx-sh-checked").first().waitFor();
	await page.keyboard.press("Control+c");
	await page.getByText(/^Copied /).waitFor();
	expect(await page.getByRole("alert").count()).toBe(0);
	await page.close();
}, 240_000);

test("hiding a filtered column clears its filter so rows are not stuck hidden", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-table tbody tr").first().waitFor();
		await page.getByLabel("name column menu", { exact: false }).click();
		await page.getByRole("menuitem", { name: "Sort descending", exact: true }).click();
		expect(await page.getByRole("button", { name: "Clear filters" }).first().isDisabled()).toBe(false);
		await page.getByLabel("Filter name").fill("zzzz");
		await page.getByText("No rows match").waitFor();
		await page.getByLabel("name column menu", { exact: false }).click();
		await page.getByRole("menuitem", { name: "Hide column" }).click();
		await page.locator(".gx-sh-table tbody tr:not(.gx-sh-nomatch)").first().waitFor({ timeout: 3000 });
		expect(await page.locator(".gx-sh-table tbody tr:not(.gx-sh-nomatch)").count()).toBe(3);
		expect(await page.getByRole("button", { name: "Clear filters" }).first().isDisabled()).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("keyboard activation of clear filters and clear selection keeps focus off body", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-table tbody tr").first().waitFor();
		await page.getByLabel("Filter title").fill("Alpha");
		const clearFilters = page.locator(".gx-sh-tabs").getByRole("button", { name: "Clear filters" });
		await clearFilters.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gx-sh-table tbody tr").length === 3);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Filter status", undefined, { timeout: 3000 });
		expect(await page.getByLabel("Filter status").evaluate((node) => node === document.activeElement)).toBe(true);
		await page.getByLabel("Select all", { exact: true }).locator("xpath=parent::label").click();
		const clearSelection = page.getByRole("button", { name: "Clear selection" });
		await clearSelection.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll("tr[aria-selected=true]").length === 0);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Select all", undefined, { timeout: 3000 });
		expect(await page.getByLabel("Select all", { exact: true }).evaluate((node) => node === document.activeElement)).toBe(true);
		await page.getByLabel("Select all", { exact: true }).locator("xpath=parent::label").click();
		await page.getByRole("tab", { name: /^Escalated/ }).click();
		await page.getByText("No escalated rows").waitFor();
		await clearSelection.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab", undefined, { timeout: 3000 });
		expect(await page.getByRole("tab", { name: /^Escalated/ }).evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("the selected row state is exposed to assistive tech", async () => {
	twoTypes = true;
	const page = await open();
	try {
		const row = page.locator(".gx-sh-table tbody tr").first();
		await row.waitFor();
		expect(await page.locator(".gx-sh-type").nth(0).getAttribute("aria-current")).toBe("true");
		expect(await page.locator(".gx-sh-type").nth(1).getAttribute("aria-current")).toBeNull();
		expect(await page.getByRole("grid").count()).toBe(1);
		expect(await page.getByRole("grid").getAttribute("aria-multiselectable")).toBe("true");
		expect(await page.getByRole("row").nth(2).getAttribute("aria-selected")).toBe("false");
		await row.locator("td").last().click();
		await page.locator(".gx-sh-checked").first().waitFor();
		expect(await page.getByRole("row", { selected: true }).count()).toBe(1);
		await page.locator(".gx-sh-type").nth(1).click();
		await page.getByRole("button", { name: "Harbor" }).waitFor();
		expect(await page.locator(".gx-sh-type").nth(0).getAttribute("aria-current")).toBeNull();
		expect(await page.locator(".gx-sh-type").nth(1).getAttribute("aria-current")).toBe("true");
	} finally {
		twoTypes = false;
		await page.close();
	}
}, 240_000);

test("context menu status change does not hijack later status menu escape and column menu preserves outside and hide focus", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-status").first().waitFor();
		const newTab = page.getByRole("tab", { name: /^New/ });
		await newTab.click();
		await page.locator(".gx-sh-table tbody tr").first().click({ button: "right" });
		await page.locator(".gx-sh-context-menu").waitFor();
		await page.locator(".gx-sh-context-menu").getByRole("menuitem", { name: "Reviewed" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-sh-status").length === 2);
		await page.locator(".gx-sh-context-menu").waitFor({ state: "hidden" });
		expect(await newTab.evaluate((node) => node === document.activeElement)).toBe(true);

		await page.getByRole("tab", { name: /^All/ }).click();
		const firstStatus = page.locator(".gx-sh-status").first();
		await firstStatus.click();
		const openMenu = page.locator(".bp6-overlay-open .bp6-menu:not([inert] *)");
		await openMenu.waitFor();
		await openMenu.getByRole("menuitem").first().focus();
		await page.keyboard.press("Escape");
		await page.locator(".bp6-portal .bp6-menu").waitFor({ state: "hidden" });
		expect(await firstStatus.evaluate((node) => node === document.activeElement)).toBe(true);

		await page.getByLabel("Title column menu").click();
		await page.locator(".gx-sh-column-portal .bp6-menu").waitFor();
		const filterTitle = page.getByLabel("Filter title");
		await filterTitle.click();
		await page.locator(".gx-sh-column-portal .bp6-menu").waitFor({ state: "hidden" });
		expect(await filterTitle.evaluate((node) => node === document.activeElement)).toBe(true);

		await page.locator(".gx-sh-status").nth(2).click();
		await openMenu.waitFor();
		await page.getByLabel("Title column menu").click();
		await page.locator(".gx-sh-column-portal:not([inert]) .bp6-menu").waitFor();
		await page.waitForFunction(() => document.querySelectorAll(".bp6-portal .bp6-menu").length === 1);
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.gx-sh-column-portal [role="menuitem"]')))).toBe(true);
		await page.keyboard.press("Escape");
		await page.locator(".gx-sh-column-portal .bp6-menu").waitFor({ state: "hidden" });

		await page.getByLabel("name column menu", { exact: false }).focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-sh-column-portal .bp6-menu").waitFor();
		await page.getByRole("menuitem", { name: "Hide column" }).focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-sh-column-portal .bp6-menu").waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Filter status", undefined, { timeout: 3000 });
		expect(await page.getByLabel("Filter status").evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("clear filters disables during sheet load and keeps focus on empty status tabs", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	const pending = Promise.withResolvers<void>();
	await page.route("**/gotham/api/v1/sheets/sheet-2", async (route) => {
		await pending.promise;
		await route.continue();
	});
	try {
		await page.goto(`http://localhost:${server.port}/workspace/sheets?sheet=sheet-1`);
		await page.locator(".gx-sh-status").first().waitFor();
		await page.locator(".gx-sh-sort").nth(1).click();
		const escalatedTab = page.getByRole("tab", { name: /^Escalated/ });
		await escalatedTab.click();
		await page.getByText("No escalated rows").waitFor();
		const clearFilters = page.locator(".gx-sh-tabs").getByRole("button", { name: "Clear filters" });
		expect(await clearFilters.isDisabled()).toBe(false);
		await clearFilters.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab", undefined, { timeout: 3000 });
		expect(await escalatedTab.evaluate((node) => node === document.activeElement)).toBe(true);
		expect(await clearFilters.isDisabled()).toBe(true);

		await page.getByRole("tab", { name: /^All/ }).click();
		await page.getByLabel("Filter title").fill("Alpha");
		expect(await clearFilters.isDisabled()).toBe(false);
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/sheets?sheet=sheet-2");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText("Loading sheet").waitFor();
		expect(await clearFilters.isDisabled()).toBe(true);
		pending.resolve();
		await page.locator(".gx-sh-status").nth(1).getByText("Escalated").waitFor();
	} finally {
		pending.resolve();
		await page.close();
	}
}, 240_000);

test("new sheet shows a saving spinner and ignores completion after switching types", async () => {
	twoTypes = true;
	const page = await open();
	let release = () => {};
	try {
		await page.locator(".gx-sh-status").first().waitFor();
		release = holdSaves();
		await page.getByRole("button", { name: "New sheet" }).click();
		await page.locator(".gx-sh-head .bp6-spinner").waitFor({ timeout: 3000 });
		expect(await page.locator(".gx-sh-head .bp6-spinner").getAttribute("aria-label")).toBe("Saving sheet");
		await page.locator(".gx-sh-type").nth(1).click();
		await page.getByRole("button", { name: "Harbor" }).waitFor();
		expect(await page.locator(".gx-sh-head .bp6-spinner").count()).toBe(0);
		release();
		await page.waitForTimeout(300);
		expect(new URL(page.url()).searchParams.get("sheet")).toBeNull();
		expect(await page.locator(".gx-sh-title-text").innerText()).toBe("Places");
		expect(await page.getByRole("button", { name: "Harbor" }).count()).toBe(1);
	} finally {
		release();
		twoTypes = false;
		await page.close();
	}
}, 240_000);

test("the final show more action focuses the first newly revealed row", async () => {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	try {
		await page.route((url) => url.pathname.includes("/objects/subjects"), (route) => route.fulfill({
			json: { data: Array.from({ length: 201 }, (_, index) => ({ ...rows[0], __primaryKey: String(index + 1), __title: `Subject ${index + 1}` })) },
		}));
		await page.goto(`http://localhost:${server.port}/workspace/sheets`);
		const more = page.getByRole("button", { name: "Show 1 more of 1" });
		await more.press("Enter");
		await more.waitFor({ state: "hidden" });
		await page.locator('tr[data-pk="201"]:focus.gx-sh-focus').waitFor({ timeout: 5000 });
		expect(await page.locator('tr[data-pk="201"]').getAttribute("aria-selected")).toBe("false");
	} finally {
		await page.close();
	}
}, 240_000);

test("dismissing a popover on a checkbox indicator preserves checkbox focus", async () => {
	const page = await open();
	try {
		const status = page.locator(".gx-sh-status").first();
		const column = page.getByLabel("Title column menu");
		const bulk = page.getByRole("button", { name: "Set status" });
		const menu = page.locator(".bp6-portal .bp6-menu");
		for (const [trigger, name, checked] of [[status, "Select all", true], [column, "Select Alpha", false], [bulk, "Select all", true], [bulk, "Select all", false]] as const) {
			await trigger.press("Enter");
			await menu.getByRole("menuitem").first().waitFor();
			await page.waitForFunction(() => Boolean(document.activeElement?.closest('.bp6-menu [role="menuitem"]')));
			const checkbox = page.getByRole("checkbox", { name, exact: true });
			await checkbox.locator("xpath=parent::label").locator(".bp6-control-indicator").click();
			await menu.waitFor({ state: "detached" });
			expect(await checkbox.evaluate((node) => node === document.activeElement)).toBe(true);
			expect(await checkbox.isChecked()).toBe(checked);
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("status menu preserves composing keyboard events", async () => {
	const page = await open();
	try {
		await page.locator(".gx-sh-status").first().click();
		const menu = page.locator(".bp6-overlay-open .bp6-menu").first();
		const first = menu.getByRole("menuitem").first();
		await first.waitFor();
		await first.focus();
		for (const legacy of [false, true]) {
			for (const key of ["ArrowDown", "Escape"]) {
				const result = await first.evaluate((node, { key, legacy }) => {
					const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 0 });
					return { accepted: node.dispatchEvent(event), focused: document.activeElement === node };
				}, { key, legacy });
				expect(result).toEqual({ accepted: true, focused: true });
				await page.waitForTimeout(400);
				expect(await menu.isVisible()).toBe(true);
			}
		}
		await first.press("ArrowDown");
		expect(await menu.getByRole("menuitem").nth(1).evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("context menu actions return focus to the invoking row when it stays visible", async () => {
	const page = await open();
	try {
		const row = page.locator('.gx-sh-table tbody tr[data-pk="1"]');
		await row.waitFor();
		await page.evaluate(() => {
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.resolve() } });
		});
		await row.click({ button: "right" });
		await page.locator(".gx-sh-context-menu").waitFor();
		await page.locator(".gx-sh-context-menu").getByRole("menuitem", { name: "Reviewed" }).focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-sh-context-menu").waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("data-pk") === "1", undefined, { timeout: 3000 });
		expect(await row.evaluate((node) => node === document.activeElement)).toBe(true);

		await row.click({ button: "right" });
		await page.locator(".gx-sh-context-menu").waitFor();
		await page.locator(".gx-sh-context-menu").getByRole("menuitem", { name: /Copy/ }).focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-sh-context-menu").waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("data-pk") === "1", undefined, { timeout: 3000 });
		expect(await row.evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);
