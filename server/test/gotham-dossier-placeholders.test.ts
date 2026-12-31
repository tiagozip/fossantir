import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";
import { cleanDossier, exportDossier } from "../lib/gotham-dossier";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json" } });

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_dossier_placeholders", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "dossier-placeholders-pass",
	});
	cookie = (await login(server.origin, "admin", "dossier-placeholders-pass")).cookie;
	const product = await call("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: "gotham" }) });
	expect(product.ok).toBe(true);
}, 240_000);

afterAll(async () => {
	await server?.stop();
});

test("placeholder marks round-trip through cleaning and flatten to text in exports", () => {
	const clean = cleanDossier({ content: [{ type: "p", spans: [{ text: "Subject", placeholder: true }, { text: " plain" }] }] });
	expect(clean.content).toEqual([{ type: "p", spans: [{ text: "Subject", placeholder: true }, { text: " plain" }] }]);
	expect(exportDossier("Template", clean.content, "pdf").toString("latin1")).toContain("(Subject plain)");
});

test("templates show a placeholder button that inserts an editable placeholder, filled by typing", async () => {
	const template = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Case template", template: true, content: [{ type: "p", spans: [{ text: "Owner: " }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(template.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.getByRole("button", { name: "Insert" }).click();
		await page.getByRole("button", { name: "Placeholder", exact: true }).click();
		await editor.locator(".gx-ds-placeholder").waitFor();
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		let stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(template.id)}`).then((r) => r.json());
		expect(JSON.stringify(stored.content)).toContain('"placeholder":true');
		await editor.locator(".gx-ds-placeholder").click();
		await page.keyboard.type("Anja Vold");
		expect(await editor.locator(".gx-ds-placeholder").count()).toBe(0);
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(template.id)}`).then((r) => r.json());
		expect(JSON.stringify(stored.content)).toContain("Anja Vold");
		expect(JSON.stringify(stored.content)).not.toContain('"placeholder":true');
	} finally {
		await browser.close();
	}
}, 240_000);

test("ordinary dossiers do not offer the placeholder button", async () => {
	const report = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Plain report", content: [{ type: "p", spans: [] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(report.id)}`);
		await page.getByLabel("Dossier text").waitFor();
		await page.getByRole("button", { name: "Insert" }).click();
		await page.getByRole("group", { name: "Link a dossier" }).waitFor();
		expect(await page.getByRole("button", { name: "Placeholder", exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("undo removes an inserted placeholder and dossier link", async () => {
	const other = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Other report", content: [{ type: "p", spans: [] }], objects: [] }),
	}).then((r) => r.json());
	const template = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Undo template", template: true, content: [{ type: "p", spans: [{ text: "Keep this" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(template.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.getByRole("button", { name: "Insert" }).click();
		await page.getByRole("button", { name: "Placeholder", exact: true }).click();
		await editor.locator(".gx-ds-placeholder").waitFor();
		await page.getByRole("button", { name: "Insert" }).click();
		await page.getByRole("group", { name: "Link a dossier" }).getByRole("button", { name: "Other report" }).click();
		await page.getByRole("link", { name: "Other report" }).waitFor();
		await page.getByRole("button", { name: "Undo" }).click();
		expect(await editor.getByRole("link", { name: "Other report" }).count()).toBe(0);
		expect(await editor.locator(".gx-ds-placeholder").count()).toBe(1);
		await page.getByRole("button", { name: "Undo" }).click();
		expect(await editor.locator(".gx-ds-placeholder").count()).toBe(0);
		expect((await editor.innerText()).trim()).toBe("Keep this");
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(template.id)}`).then((r) => r.json());
		expect(stored.content).toEqual([{ type: "p", spans: [{ text: "Keep this" }] }]);
	} finally {
		await browser.close();
	}
}, 240_000);
