import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Browser;
let cookie: string;

beforeAll(async () => {
	server = await startServer("fossantir_test_dossier_detail", {
		FOSSANTIR_PRODUCT: "gotham",
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "dossier-detail-pass",
		FOSSANTIR_CAP_DIFFICULTY: "1",
	});
	cookie = (await login(server.origin, "admin", "dossier-detail-pass")).cookie;
	browser = await chromium.launch({ headless: true });
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
});

test("editor text and object mentions use legible light-surface colors", async () => {
	const response = await fetch(`${server.origin}/gotham/api/v1/dossiers`, {
		method: "POST",
		headers: { cookie, origin: server.origin, "content-type": "application/json" },
		body: JSON.stringify({
			title: "Report",
			content: [
				{ type: "h1", spans: [{ text: "Report" }] },
				{ type: "h2", spans: [{ text: "Situation" }] },
				{ type: "h3", spans: [{ text: "Detail" }] },
				{ type: "p", spans: [{ text: "About " }, { object: "inv_people/P1", label: "Person" }] },
				{ type: "ul", spans: [{ text: "First finding" }] },
				{ type: "ul", spans: [{ text: "Second finding" }] },
			],
		}),
	});
	expect(response.ok).toBe(true);
	const dossier = await response.json();
	const context = await browser.newContext({ viewport: { width: 1165, height: 701 } });
	await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
	const page = await context.newPage();
	await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(dossier.id)}`);
	await page.locator(".gx-ds-doc h3").waitFor();
	const mention = page.locator(".gx-ds-chip");
	for (const width of [1165, 320]) {
		await page.setViewportSize({ width, height: 701 });
		await page.locator(".gx-ds-doc h2").click();
		await page.keyboard.press("Tab");
		expect(await mention.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
		expect(await mention.evaluate((element) => getComputedStyle(element).outline)).toBe("rgb(73, 105, 148) solid 2px");
	}
	await page.setViewportSize({ width: 1165, height: 701 });
	const details = await page.locator(".gx-ds-doc").evaluate((editor) => {
		const style = (selector: string) => getComputedStyle(editor.querySelector(selector)!);
		const chip = style(".gx-ds-chip");
		const h2 = style("h2");
		return {
			body: getComputedStyle(editor).color,
			h1: style("h1").color,
			h2: h2.color,
			h2Font: h2.fontSize,
			h2LetterSpacing: h2.letterSpacing,
			h3: style("h3").color,
			chip: chip.color,
			chipHeight: editor.querySelector(".gx-ds-chip")!.getBoundingClientRect().height,
			chipBorder: chip.borderTopColor,
			background: chip.backgroundColor,
		};
	});
	expect(details).toEqual({
		body: "rgb(28, 33, 39)",
		h1: "rgb(28, 33, 39)",
		h2: "rgb(28, 33, 39)",
		h2Font: "19px",
		h2LetterSpacing: "-0.1px",
		h3: "rgb(28, 33, 39)",
		chip: "rgb(73, 105, 148)",
		chipHeight: 20,
		chipBorder: "rgb(229, 232, 235)",
		background: "rgb(246, 247, 249)",
	});
	const toolbar = await page.locator(".gx-ds-toolbar").evaluate((element) => {
		const first = element.querySelector<HTMLElement>(".gx-ds-tool");
		const icon = first?.querySelector<SVGElement>("svg");
		const style = element.querySelector<HTMLElement>(".gx-ds-style");
		const styleIcon = style?.querySelector<SVGElement>(":scope > svg");
		const detail = (label: string) => {
			const button = element.querySelector<HTMLElement>(`[aria-label="${label}"]`);
			return { width: button?.getBoundingClientRect().width, icon: button?.querySelector("svg")?.getBoundingClientRect().width };
		};
		const toolbarStyle = getComputedStyle(element);
		return {
			gap: toolbarStyle.columnGap,
			padding: [toolbarStyle.paddingLeft, toolbarStyle.paddingRight],
			boldIconX: element.querySelector('[aria-label="Bold"] svg')?.getBoundingClientRect().x,
			icon: icon?.getBoundingClientRect().width,
			button: first?.getBoundingClientRect().width,
			style: style?.getBoundingClientRect().width,
			styleIcon: styleIcon?.getAttribute("viewBox"),
			decreaseIndent: element.querySelector('[aria-label="Decrease indent"]'),
			increaseIndent: element.querySelector('[aria-label="Increase indent"]'),
			addLink: detail("Add link"),
		};
	});
	expect(toolbar).toEqual({
		gap: "2px",
		padding: ["6px", "6px"],
		boldIconX: 263,
		icon: 14,
		button: 24,
		style: 168,
		styleIcon: "0 0 16 16",
		decreaseIndent: null,
		increaseIndent: null,
		addLink: { width: 24, icon: 14 },
	});
	const textStyle = page.locator(".gx-ds-style");
	await page.locator(".gx-ds-doc h2").click();
	await page.locator('.gx-ds-style[data-style="h2"]').waitFor();
	const headingIcon = await textStyle.locator(":scope > svg").innerHTML();
	await page.locator(".gx-ds-doc p").click({ position: { x: 2, y: 2 } });
	await page.locator('.gx-ds-style[data-style="p"]').waitFor();
	expect(await textStyle.locator(":scope > svg").innerHTML()).not.toBe(headingIcon);
	expect(await page.locator(".gx-ds-doc h2").textContent()).toBe("Situation");
	await page.locator(".gx-ds-doc p").first().evaluate((paragraph) => {
		const text = paragraph.firstChild!;
		const range = document.createRange();
		range.setStart(text, 1);
		range.setEnd(text, 5);
		const selection = getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);
	});
	const linkUrl = page.getByRole("textbox", { name: "Link URL" });
	await page.getByRole("button", { name: "Add link" }).click();
	await linkUrl.press("Escape");
	expect(await page.locator(".gx-ds-doc a").count()).toBe(0);
	await page.getByRole("button", { name: "Add link" }).click();
	await linkUrl.fill("javascript:alert(1)");
	await linkUrl.press("Enter");
	await page.getByRole("alert").filter({ hasText: "Enter a web address" }).waitFor();
	expect(await page.locator(".gx-ds-doc a").count()).toBe(0);
	await linkUrl.fill("https://example.com/evidence");
	await page.getByRole("button", { name: "Apply" }).click();
	const link = page.locator('.gx-ds-doc a[href="https://example.com/evidence"]');
	await link.waitFor();
	expect(await link.getAttribute("rel")).toBe("noopener noreferrer");
	expect(await link.getAttribute("target")).toBe("_blank");
	expect(await link.textContent()).toBe("bout");
	expect(await page.locator(".gx-ds-doc p").first().textContent()).toContain("About ");
	const savedSpans = async () => (await fetch(`${server.origin}/gotham/api/v1/dossiers/${dossier.id}`, { headers: { cookie } }).then((r) => r.json())).content[3].spans;
	const linked = (spans: { href?: string }[]) => spans.some((span) => span.href === "https://example.com/evidence");
	for (let i = 0; i < 100 && !linked(await savedSpans()); i++) await Bun.sleep(100);
	expect(await savedSpans()).toEqual([{ text: "A" }, { text: "bout", href: "https://example.com/evidence" }, { text: " " }, { object: "inv_people/P1", label: expect.any(String) }]);
	await page.reload();
	const reopenedLink = page.locator('.gx-ds-doc a[href="https://example.com/evidence"]');
	await reopenedLink.waitFor();
	expect(await reopenedLink.getAttribute("target")).toBe("_blank");
	expect(await reopenedLink.textContent()).toBe("bout");
	expect(await reopenedLink.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(33, 93, 176)");
	await reopenedLink.hover();
	expect(await reopenedLink.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(24, 74, 144)");
	const listGap = await page.locator(".gx-ds-doc ul").evaluate((ul) => {
		const [first, second] = ul.querySelectorAll("li");
		if (!first || !second) throw new Error("Missing list items");
		return second.getBoundingClientRect().top - first.getBoundingClientRect().bottom;
	});
	expect(listGap).toBe(6);
	expect(await page.locator(".gx-ds-doc .gx-ds-chip").count()).toBe(1);
	const title = await page.locator(".gx-ds-outline-title").evaluate((element) => {
		const style = getComputedStyle(element);
		return { weight: style.fontWeight, lineHeight: style.lineHeight, paddingLeft: style.paddingLeft, paddingBottom: style.paddingBottom };
	});
	expect(title).toEqual({ weight: "600", lineHeight: "12px", paddingLeft: "13.25px", paddingBottom: "3px" });
	await context.close();
}, 240_000);

test("home titles remain readable beside report metadata at narrow widths", async () => {
	const title = `Narrow report ${"review ".repeat(14)}end`;
	const response = await fetch(`${server.origin}/gotham/api/v1/dossiers`, {
		method: "POST",
		headers: { cookie, origin: server.origin, "content-type": "application/json" },
		body: JSON.stringify({ title, objects: ["inv_people/P1", "inv_people/P2"], content: [{ type: "p", spans: [{ text: "Body" }] }] }),
	});
	expect(response.ok).toBe(true);
	for (const width of [320, 600, 1165]) {
		const context = await browser.newContext({ viewport: { width, height: 701 } });
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier`);
		const row = page.locator(".gx-ds-home-row").filter({ has: page.getByText(title.trim(), { exact: true }) });
		await row.waitFor();
		const checkRow = () => row.evaluate((element) => {
			const rect = (selector: string) => element.querySelector(selector)!.getBoundingClientRect();
			const title = rect(".gx-ds-home-title");
			const count = rect(".gx-ds-home-meta");
			const date = rect(".gx-ds-home-when");
			const trash = rect('[aria-label^="Move"]');
			return { titleWidth: title.width, titleBottom: title.bottom, countTop: count.top, countRight: count.right, dateLeft: date.left, dateRight: date.right, trashLeft: trash.left, client: element.clientWidth, scroll: element.scrollWidth };
		});
		for (const longAttribution of [false, true]) {
			if (longAttribution) {
				await row.locator(".gx-ds-home-when").evaluate((element) => {
					element.textContent = `12/31/2026 • ${"Long reviewer name ".repeat(20)}end`;
				});
			}
			const bounds = await checkRow();
			expect(bounds.titleWidth).toBeGreaterThan(150);
			expect(bounds.countRight).toBeLessThanOrEqual(bounds.dateLeft);
			expect(bounds.dateRight).toBeLessThanOrEqual(bounds.trashLeft);
			expect(bounds.scroll).toBe(bounds.client);
			if (width <= 600) expect(bounds.countTop).toBeGreaterThanOrEqual(bounds.titleBottom);
		}
		await context.close();
	}
}, 240_000);

test("long object mentions stay inside the editor without obscuring following text", async () => {
	const label = `Long object ${"description ".repeat(80)}end`;
	const response = await fetch(`${server.origin}/gotham/api/v1/dossiers`, {
		method: "POST",
		headers: { cookie, origin: server.origin, "content-type": "application/json" },
		body: JSON.stringify({ title: "Long mention", content: [{ type: "p", spans: [{ object: "inv_people/P1", label }, { text: " followed by text" }] }] }),
	});
	expect(response.ok).toBe(true);
	const dossier = await response.json();
	const context = await browser.newContext({ viewport: { width: 600, height: 701 } });
	await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
	const page = await context.newPage();
	await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(dossier.id)}`);
	const chip = page.locator(".gx-ds-chip");
	await chip.waitFor();
	const bounds = await chip.evaluate((element) => {
		const doc = element.closest<HTMLElement>(".gx-ds-doc")!;
		const chipRect = element.getBoundingClientRect();
		const paragraphRect = element.parentElement!.getBoundingClientRect();
		return { chipRight: chipRect.right, paragraphRight: paragraphRect.right, height: chipRect.height, text: element.textContent, trailing: element.nextSibling?.textContent, docScroll: doc.scrollWidth, docWidth: doc.clientWidth };
	});
	expect(bounds.chipRight).toBeLessThanOrEqual(bounds.paragraphRight);
	expect(bounds.height).toBe(20);
	expect(bounds.text).toBe(label.slice(0, 500));
	expect(bounds.trailing).toContain("followed by text");
	expect(bounds.docScroll).toBe(bounds.docWidth);
	await context.close();
}, 240_000);
