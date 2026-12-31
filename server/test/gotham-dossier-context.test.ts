import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json" } });

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_dossier_context", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "dossier-context-pass",
	});
	cookie = (await login(server.origin, "admin", "dossier-context-pass")).cookie;
	const product = await call("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: "gotham" }) });
	expect(product.ok).toBe(true);
}, 400_000);

afterAll(async () => {
	await server?.stop();
});

const open = async () => {
	const browser = await chromium.launch({ headless: true });
	const context = await browser.newContext();
	await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
	return { browser, page: await context.newPage() };
};

test("right-click on a Home row opens a menu that copies, templates and trashes", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Row menu case", content: [{ type: "p", spans: [{ text: "Evidence" }] }], objects: [] }),
	}).then((r) => r.json());
	const { browser, page } = await open();
	try {
		await page.goto(`${server.origin}/workspace/dossier`, { timeout: 120_000 });
		const row = page.locator(".gx-ds-home-row").filter({ hasText: "Row menu case" });
		await row.waitFor({ timeout: 90_000 });
		await row.click({ button: "right" });
		const menu = page.locator(".gx-ds-row-menu");
		await menu.getByRole("menuitem", { name: "Open", exact: true }).waitFor();
		expect(await menu.getByRole("menuitem").allInnerTexts()).toEqual(["Open", "Open in new tab", "Copy link", "Save copy as template", "Move to trash"]);

		await menu.getByRole("menuitem", { name: "Save copy as template" }).click();
		await page.waitForURL(/dossier=/, { timeout: 60_000 });
		const all = await call("/gotham/api/v1/dossiers").then((r) => r.json());
		const copy = all.data.find((d: { title: string; template?: boolean; id: string }) => d.template === true && d.id !== created.id);
		expect(copy.template).toBe(true);
		expect(copy.title).toBe("Untitled template");
		expect(copy.content).toEqual([{ type: "p", spans: [{ text: "Evidence" }] }]);

		await page.goto(`${server.origin}/workspace/dossier`, { timeout: 120_000 });
		await row.waitFor();
		await row.click({ button: "right" });
		await page.locator(".gx-ds-row-menu").getByRole("menuitem", { name: "Move to trash" }).click();
		await row.waitFor({ state: "detached", timeout: 30_000 });
		const after = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`);
		expect(after.status).toBe(404);
	} finally {
		await browser.close();
	}
}, 400_000);

test("right-click on a mention offers open and unlink, and unlinking keeps the text", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({
			title: "Chip menu case",
			content: [{ type: "p", spans: [{ text: "See " }, { object: "Aircraft/ghost-1", label: "Ghost aircraft" }, { text: " here" }] }],
			objects: ["Aircraft/ghost-1"],
		}),
	}).then((r) => r.json());
	const { browser, page } = await open();
	try {
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`, { timeout: 120_000 });
		const chip = page.getByLabel("Dossier text").locator(".gx-ds-chip");
		await chip.waitFor({ timeout: 90_000 });
		await chip.click({ button: "right" });
		const menu = page.locator(".gx-ds-chip-menu");
		await menu.getByRole("menuitem", { name: "Open object" }).waitFor();
		await menu.getByRole("menuitem", { name: "Unlink object" }).click();
		await page.getByLabel("Dossier text").getByText("See Ghost aircraft here").waitFor();
		expect(await page.getByLabel("Dossier text").locator(".gx-ds-chip").count()).toBe(0);
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor({ timeout: 30_000 });
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(stored.objects).toEqual([]);
		expect(JSON.stringify(stored.content)).not.toContain('"object"');
	} finally {
		await browser.close();
	}
}, 400_000);

test("arrow keys, Home and End move focus along the formatting toolbar", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Toolbar keys", content: [{ type: "p", spans: [{ text: "x" }] }], objects: [] }),
	}).then((r) => r.json());
	const { browser, page } = await open();
	try {
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`, { timeout: 120_000 });
		const undo = page.getByLabel("Undo");
		await undo.waitFor({ timeout: 90_000 });
		const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName);
		await undo.focus();
		await page.keyboard.press("ArrowRight");
		expect(await focused()).toBe("Redo");
		await page.getByLabel("Text style").focus();
		await page.keyboard.press("ArrowLeft");
		expect(await focused()).toBe("Text style");
		await page.getByLabel("Bold").focus();
		await page.keyboard.press("ArrowLeft");
		expect(await focused()).toBe("Text style");
		await page.getByLabel("Redo").focus();
		await page.keyboard.press("ArrowLeft");
		expect(await focused()).toBe("Undo");
		await page.keyboard.press("End");
		expect(await page.evaluate(() => document.activeElement?.closest(".gx-ds-toolbar") !== null && document.activeElement?.textContent)).toBe("Linked objects 0");
		await page.keyboard.press("Home");
		expect(await focused()).toBe("Undo");
		await page.keyboard.press("ArrowLeft");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Linked objects 0");
	} finally {
		await browser.close();
	}
}, 400_000);

test("Ctrl or Cmd+K links the selected text through the same prompt as Add link", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Link key", content: [{ type: "p", spans: [{ text: "Source page" }] }], objects: [] }),
	}).then((r) => r.json());
	const { browser, page } = await open();
	try {
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`, { timeout: 120_000 });
		const editor = page.getByLabel("Dossier text");
		await editor.getByText("Source page").waitFor({ timeout: 90_000 });
		const prompts: string[] = [];
		page.on("dialog", (dialog) => {
			prompts.push(dialog.type());
			void dialog.dismiss();
		});
		await editor.getByText("Source page").dblclick();
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.press("ControlOrMeta+k");
		const url = page.getByRole("textbox", { name: "Link URL" });
		await url.waitFor();
		expect(await page.getByRole("button", { name: "Add link" }).getAttribute("aria-expanded")).toBe("true");
		await url.fill("https://example.org/evidence");
		await url.press("Enter");
		await editor.locator("a").waitFor();
		expect(prompts).toEqual([]);
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor({ timeout: 30_000 });
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(stored.content).toEqual([{ type: "p", spans: [{ text: "Source page", href: "https://example.org/evidence" }] }]);
	} finally {
		await browser.close();
	}
}, 400_000);

test("arrow keys move focus between outline headings and Enter jumps to the focused one", async () => {
	const heading = (type: string, text: string) => ({ type, spans: [{ text }] });
	const filler = Array.from({ length: 40 }, (_, i) => ({ type: "p", spans: [{ text: `Filler ${i}` }] }));
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Outline keys", content: [heading("h1", "Alpha"), ...filler, heading("h2", "Bravo"), ...filler, heading("h2", "Charlie")], objects: [] }),
	}).then((r) => r.json());
	const { browser, page } = await open();
	try {
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`, { timeout: 120_000 });
		const items = page.locator(".gx-ds-outline-item");
		await items.first().waitFor({ timeout: 90_000 });
		const focusedText = () => page.evaluate(() => document.activeElement?.textContent);
		await items.first().focus();
		await page.keyboard.press("ArrowDown");
		expect(await focusedText()).toBe("Bravo");
		await page.keyboard.press("End");
		expect(await focusedText()).toBe("Charlie");
		await page.keyboard.press("ArrowDown");
		expect(await focusedText()).toBe("Alpha");
		await page.keyboard.press("ArrowUp");
		expect(await focusedText()).toBe("Charlie");
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => {
			const heading = [...document.querySelectorAll(".gx-ds-doc h2")].find((h) => h.textContent === "Charlie");
			const page = document.querySelector(".gx-ds-doc")?.getBoundingClientRect();
			const box = heading?.getBoundingClientRect();
			return !!box && !!page && box.top >= 0 && box.top < window.innerHeight;
		});
		expect(await focusedText()).toBe("Charlie");
		await page.keyboard.press("Home");
		expect(await focusedText()).toBe("Alpha");
	} finally {
		await browser.close();
	}
}, 400_000);

test("right-click on a linked object row opens the same menu and unlink removes the row", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Panel menu", content: [{ type: "p", spans: [{ text: "Notes" }] }], objects: ["Aircraft/ghost-2"] }),
	}).then((r) => r.json());
	const { browser, page } = await open();
	try {
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`, { timeout: 120_000 });
		await page.getByRole("button", { name: /Linked objects/ }).click({ timeout: 90_000 });
		const row = page.locator(".gx-ds-obj");
		await row.waitFor();
		await row.click({ button: "right" });
		const menu = page.locator(".gx-ds-chip-menu");
		await menu.getByRole("menuitem", { name: "Open object" }).waitFor();
		await menu.getByRole("menuitem", { name: "Unlink object" }).click();
		await row.waitFor({ state: "detached" });
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor({ timeout: 30_000 });
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(stored.objects).toEqual([]);
	} finally {
		await browser.close();
	}
}, 400_000);
