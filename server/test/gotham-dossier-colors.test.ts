import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";
import { cleanDossier } from "../lib/gotham-dossier";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Browser;
let cookie: string;

beforeAll(async () => {
	server = await startServer("fossantir_test_dossier_colors", { FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_ADMIN_USERNAME: "admin", FOSSANTIR_ADMIN_PASSWORD: "dossier-colors-pass", FOSSANTIR_CAP_DIFFICULTY: "1" });
	cookie = (await login(server.origin, "admin", "dossier-colors-pass")).cookie;
	browser = await chromium.launch({ headless: true });
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
});

test("color fields accept only bounded hex values", () => {
	const result = cleanDossier({ content: [{ type: "p", spans: [{ text: "a", color: "#ABCDEF", highlight: "#fedcba" }, { text: "b", color: "red", highlight: "url(javascript:bad)" }] }] });
	expect(result.content).toEqual([{ type: "p", spans: [{ text: "a", color: "#abcdef", highlight: "#fedcba" }, { text: "b" }] }]);
});

test("toolbar colors survive editing, persistence and reopening", async () => {
	const response = await fetch(`${server.origin}/gotham/api/v1/dossiers`, { method: "POST", headers: { cookie, origin: server.origin, "content-type": "application/json" }, body: JSON.stringify({ title: "Colors", content: [{ type: "p", spans: [{ text: "Alpha Beta" }] }] }) });
	const doc = await response.json();
	const context = await browser.newContext({ viewport: { width: 1165, height: 701 } });
	await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
	const page = await context.newPage();
	await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(doc.id)}`);
	await page.locator(".gx-ds-doc p").waitFor();
	await page.locator(".gx-ds-doc p").evaluate((el) => { const range = document.createRange(); range.setStart(el.firstChild!, 0); range.setEnd(el.firstChild!, 5); const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(range); });
	await page.getByRole("button", { name: "Text color", exact: true }).click();
	const palette = await page.locator(".gx-ds-color-popover").evaluate((popover) => {
		const content = popover.querySelector<HTMLElement>(".bp6-popover-content")!;
		const button = popover.querySelector<HTMLElement>(".gx-ds-colors .bp6-button")!;
		return { background: getComputedStyle(content).backgroundColor, color: getComputedStyle(content).color, button: button.getBoundingClientRect().width, buttonColor: getComputedStyle(button).color };
	});
	expect(palette).toEqual({ background: "rgb(246, 247, 249)", color: "rgb(28, 33, 39)", button: 28, buttonColor: "rgb(95, 107, 124)" });
	await page.getByRole("button", { name: "Text color #c23030" }).click();
	await page.waitForFunction(() => !document.querySelector(".gx-ds-colors"));
	expect(await page.locator(".gx-ds-doc").evaluate((el) => el === document.activeElement)).toBe(true);
	const savedColor = async () => (await fetch(`${server.origin}/gotham/api/v1/dossiers/${encodeURIComponent(doc.id)}`, { headers: { cookie } }).then((r) => r.json())).content?.[0]?.spans?.[0]?.color;
	for (let i = 0; i < 50 && (await savedColor()) !== "#c23030"; i++) await Bun.sleep(100);
	expect(await savedColor()).toBe("#c23030");
	await page.reload();
	await page.waitForLoadState("networkidle");
	await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>(".gx-ds-doc p span")].some((el) => getComputedStyle(el).color === "rgb(194, 48, 48)"));
	expect(await page.locator(".gx-ds-doc p span").first().evaluate((el) => getComputedStyle(el).color)).toBe("rgb(194, 48, 48)");
	await page.locator(".gx-ds-doc p span").first().evaluate((el) => { const range = document.createRange(); range.selectNodeContents(el); const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(range); });
	await page.getByRole("button", { name: "Highlight color", exact: true }).click();
	await page.getByRole("button", { name: "Highlight color #fff1b8" }).click();
	const savedHighlight = async () => (await fetch(`${server.origin}/gotham/api/v1/dossiers/${encodeURIComponent(doc.id)}`, { headers: { cookie } }).then((r) => r.json())).content?.[0]?.spans?.[0]?.highlight;
	for (let i = 0; i < 50 && (await savedHighlight()) !== "#fff1b8"; i++) await Bun.sleep(100);
	expect(await savedHighlight()).toBe("#fff1b8");
	await page.reload();
	await page.waitForLoadState("networkidle");
	await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>(".gx-ds-doc p span")].some((el) => getComputedStyle(el).backgroundColor === "rgb(255, 241, 184)"));
	expect(await page.locator(".gx-ds-doc p span").first().evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 241, 184)");
	await page.getByRole("button", { name: /^Linked objects/ }).click();
	await page.getByRole("button", { name: "Text color", exact: true }).click();
	await page.getByPlaceholder("Link an object").click();
	await page.waitForFunction(() => !document.querySelector(".gx-ds-colors"));
	expect(await page.getByPlaceholder("Link an object").evaluate((el) => el === document.activeElement)).toBe(true);
	await page.getByRole("button", { name: "Highlight color", exact: true }).click();
	await page.getByRole("button", { name: "Highlight color #ffffff" }).waitFor();
	await page.keyboard.press("Escape");
	await page.waitForFunction(() => !document.querySelector(".gx-ds-colors"));
	expect(await page.getByRole("button", { name: "Highlight color", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
	expect(await savedHighlight()).toBe("#fff1b8");
	await context.close();
}, 240_000);
