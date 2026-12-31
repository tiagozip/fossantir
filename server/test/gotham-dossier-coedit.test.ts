import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json" } });

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_dossier_coedit", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "dossier-coedit-pass",
	});
	cookie = (await login(server.origin, "admin", "dossier-coedit-pass")).cookie;
	const product = await call("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: "gotham" }) });
	expect(product.ok).toBe(true);
}, 400_000);

afterAll(async () => {
	await server?.stop();
});

const block = (text: string) => ({ type: "p", spans: [{ text }] });

test("an open dossier picks up edits saved by another editor without losing the local caret", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Shared case", content: [block("First paragraph"), block("Second paragraph")], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`, { timeout: 120_000 });
		const editor = page.getByLabel("Dossier text");
		await editor.getByText("Second paragraph").waitFor({ timeout: 90_000 });
		await editor.getByText("Second paragraph").click();
		await page.keyboard.press("End");

		const update = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`, {
			method: "PUT",
			body: JSON.stringify({ content: [block("First paragraph"), block("Second paragraph"), block("Added by a colleague")] }),
		});
		expect(update.ok).toBe(true);

		await editor.getByText("Added by a colleague").waitFor({ timeout: 15_000 });
		await page.keyboard.type(" and me");
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(stored.content).toEqual([block("First paragraph"), block("Second paragraph and me"), block("Added by a colleague")]);
	} finally {
		await browser.close();
	}
}, 400_000);

test("a backwards selection follows its paragraphs when a colleague inserts a new introduction", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Shared draft", content: [block("Local draft"), block("Needs review"), block("Footer")], objects: [] }),
	}).then((r) => r.json());
	const path = `/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`;
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`, { timeout: 120_000, waitUntil: "domcontentloaded" });
		const editor = page.getByLabel("Dossier text");
		await editor.getByText("Needs review").click({ timeout: 90_000 });
		await editor.evaluate((root) => {
			const start = root.children[0].firstChild;
			const end = root.children[1].firstChild;
			if (!start || !end) throw new Error("Missing paragraphs");
			getSelection()?.setBaseAndExtent(end, 5, start, 6);
		});
		const selected = await page.evaluate(() => getSelection()?.toString());
		expect(selected).toContain("draft");
		await call(path, { method: "PUT", body: JSON.stringify({ content: [block("New introduction"), block("Local draft"), block("Needs review"), block("New footer")] }) });
		await editor.getByText("New footer").waitFor();
		expect(await page.evaluate(() => getSelection()?.toString())).toBe(selected);
		expect(await page.evaluate(() => getSelection()?.anchorNode?.textContent)).toBe("Needs review");
		await page.keyboard.type("team");
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		const stored = await call(path).then((r) => r.json());
		expect(stored.content).toEqual([block("New introduction"), block("Local team review"), block("New footer")]);
	} finally {
		await browser.close();
	}
}, 400_000);

test("a remote read already in flight does not replace live composition nodes", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Survey draft", content: [block("First draft")], objects: [] }),
	}).then((res) => res.json());
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
		const editor = page.getByLabel("Dossier text");
		await editor.getByText("First draft").click({ timeout: 90_000 });
		const cdp = await context.newCDPSession(page);
		const url = `${server.origin}/gotham/api/v1/dossiers/${created.id}`;
		const gate = Promise.withResolvers<void>();
		const received = Promise.withResolvers<void>();
		await page.route(url, async (route) => {
			if (route.request().method() !== "GET") return route.continue();
			received.resolve();
			await gate.promise;
			await route.continue();
		});
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await received.promise;
		await cdp.send("Input.imeSetComposition", { text: "あ", selectionStart: 1, selectionEnd: 1 });
		await page.getByText("Saved", { exact: true }).waitFor();
		const composing = await editor.innerText();
		expect(composing).toContain("あ");
		const update = await call(`/gotham/api/v1/dossiers/${created.id}`, { method: "PUT", body: JSON.stringify({ content: [block("Another author")] }) });
		expect(update.ok).toBe(true);
		const response = page.waitForResponse((res) => res.url() === url && res.request().method() === "GET");
		gate.resolve();
		await (await response).finished();
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await page.waitForTimeout(3500);
		expect(await editor.innerText()).toBe(composing);
		await cdp.send("Input.insertText", { text: "安" });
		expect(await editor.innerText()).toContain("安");
	} finally {
		await browser.close();
	}
}, 400_000);

test("remote changes are not applied over unsaved local typing", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Busy case", content: [block("Alpha")], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.route(`**/gotham/api/v1/dossiers/${created.id}`, async (route) => {
			if (route.request().method() === "PUT") await new Promise((resolve) => setTimeout(resolve, 6000));
			await route.continue();
		});
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`, { timeout: 120_000 });
		const editor = page.getByLabel("Dossier text");
		await editor.getByText("Alpha").waitFor({ timeout: 90_000 });
		await editor.getByText("Alpha").click();
		await page.keyboard.press("End");
		await page.keyboard.type(" local");
		await page.keyboard.press("ControlOrMeta+s");
		await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`, {
			method: "PUT",
			body: JSON.stringify({ content: [block("Remote only")] }),
		});
		await page.waitForTimeout(4000);
		expect(await editor.innerText()).toContain("Alpha local");
		await page.getByText("Saved", { exact: true }).waitFor({ timeout: 15_000 });
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(stored.content).toEqual([block("Alpha local")]);
	} finally {
		await browser.close();
	}
}, 400_000);
