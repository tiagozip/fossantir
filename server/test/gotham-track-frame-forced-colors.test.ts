import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");
let output: string | undefined;

beforeAll(async () => {
	output = await mkdtemp(resolve(tmpdir(), "gotham-track-frame-fc-"));
	const html = resolve(output, "index.html");
	const build = await Bun.build({
		entrypoints: [resolve(import.meta.dir, "fixtures/gotham-track-frame.tsx")],
		outdir: output,
		target: "browser",
		format: "iife",
	});
	expect(build.success).toBe(true);
	await Bun.write(
		html,
		`<html class="bp6-dark"><head><link rel="stylesheet" href="${resolve(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")}"><link rel="stylesheet" href="${resolve(root, "web/gotham/gotham.css")}"><style>html,body,#root{margin:0;width:100%;height:100%}.gx-gaia-body{height:100%}.gx-map-area{background:#282d34}</style></head><body class="bp6-dark"><div id="root"></div><script src="./gotham-track-frame.js"></script></body></html>`,
	);
});

afterAll(async () => {
	if (!output) return;
	await rm(output, { recursive: true, force: true });
});

test("track frame preserves count pill boundary and search focus outline in forced colors without altering dark mode", async () => {
	if (!output) throw new Error("Track frame fixture was not built");
	const html = resolve(output, "index.html");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1203, height: 616 } });
		await page.emulateMedia({ forcedColors: "active" });
		await page.goto(`file://${html}`);
		const fcSearch = page.getByPlaceholder("Search tracks");
		await fcSearch.focus();
		const fcMetrics = await page.evaluate(() => {
			const count = document.querySelector<HTMLElement>(".gx-track-panel-count");
			const input = document.querySelector<HTMLElement>(".gx-track-panel-tools .bp6-input");
			const pane = document.querySelector<HTMLElement>(".gx-track-panel");
			const head = document.querySelector<HTMLElement>(".gx-track-panel-head");
			const tools = document.querySelector<HTMLElement>(".gx-track-panel-tools");
			const footer = document.querySelector<HTMLElement>(".gx-track-panel-footer");
			if (!count || !input || !pane || !head || !tools || !footer) throw new Error("Missing track frame elements");
			const probe = document.createElement("div");
			probe.style.outline = "2px solid Highlight";
			document.body.append(probe);
			const highlightColor = getComputedStyle(probe).outlineColor;
			probe.remove();
			const countStyle = getComputedStyle(count);
			const inputStyle = getComputedStyle(input);
			return {
				forced: matchMedia("(forced-colors: active)").matches,
				highlightColor,
				countOutline: `${countStyle.outlineStyle} ${countStyle.outlineWidth}`,
				countOffset: countStyle.outlineOffset,
				inputOutline: `${inputStyle.outlineStyle} ${inputStyle.outlineWidth}`,
				inputOutlineColor: inputStyle.outlineColor,
				inputOutlineOffset: inputStyle.outlineOffset,
				paneBorderRightWidth: getComputedStyle(pane).borderRightWidth,
				headBorderBottomWidth: getComputedStyle(head).borderBottomWidth,
				toolsBorderBottomWidth: getComputedStyle(tools).borderBottomWidth,
				footerBorderTopWidth: getComputedStyle(footer).borderTopWidth,
			};
		});
		expect(fcMetrics.forced).toBe(true);
		expect(fcMetrics.countOutline).toBe("solid 1px");
		expect(fcMetrics.countOffset).toBe("-1px");
		expect(fcMetrics.inputOutline).toBe("solid 2px");
		expect(fcMetrics.inputOutlineColor).toBe(fcMetrics.highlightColor);
		expect(fcMetrics.inputOutlineOffset).toBe("-2px");
		expect(fcMetrics.paneBorderRightWidth).toBe("1px");
		expect(fcMetrics.headBorderBottomWidth).toBe("1px");
		expect(fcMetrics.toolsBorderBottomWidth).toBe("1px");
		expect(fcMetrics.footerBorderTopWidth).toBe("1px");

		const close = page.getByRole("button", { name: "Close live tracks" });
		await close.focus();
		const closeStyle = await close.evaluate((node) => {
			const style = getComputedStyle(node);
			return { outline: `${style.outlineStyle} ${style.outlineWidth}`, offset: style.outlineOffset, color: style.outlineColor };
		});
		expect(closeStyle.outline).toBe("solid 2px");
		expect(closeStyle.offset).toBe("-2px");
		expect(closeStyle.color).toBe(fcMetrics.highlightColor);

		const mine = page.getByRole("button", { name: "My objects" });
		await mine.click();
		expect(await mine.getAttribute("aria-pressed")).toBe("true");
		await fcSearch.focus();
		const activeMineStyle = await mine.evaluate((node) => {
			const style = getComputedStyle(node);
			return { outline: `${style.outlineStyle} ${style.outlineWidth}`, offset: style.outlineOffset, color: style.outlineColor };
		});
		expect(activeMineStyle.outline).toBe("solid 1px");
		expect(activeMineStyle.offset).toBe("-2px");
		expect(activeMineStyle.color).toBe(fcMetrics.highlightColor);

		await page.getByLabel("Toggle long list").evaluate((node: HTMLElement) => node.click());
		await fcSearch.fill("DeliveryVan".repeat(100));
		const list = page.getByRole("region", { name: "Track list" });
		const footer = page.getByRole("region", { name: "Track notice" });
		await mine.focus();
		await page.keyboard.press("Tab");
		const listFocusStyle = await list.evaluate((node) => {
			const style = getComputedStyle(node);
			return { focused: document.activeElement === node, outline: `${style.outlineStyle} ${style.outlineWidth}`, offset: style.outlineOffset, color: style.outlineColor };
		});
		expect(listFocusStyle.focused).toBe(true);
		expect(listFocusStyle.outline).toBe("solid 2px");
		expect(listFocusStyle.offset).toBe("-2px");
		expect(listFocusStyle.color).toBe(fcMetrics.highlightColor);

		await page.keyboard.press("Tab");
		const footerFocusStyle = await footer.evaluate((node) => {
			const style = getComputedStyle(node);
			return { focused: document.activeElement === node, outline: `${style.outlineStyle} ${style.outlineWidth}`, offset: style.outlineOffset, color: style.outlineColor };
		});
		expect(footerFocusStyle.focused).toBe(true);
		expect(footerFocusStyle.outline).toBe("solid 2px");
		expect(footerFocusStyle.offset).toBe("-2px");
		expect(footerFocusStyle.color).toBe(fcMetrics.highlightColor);

		await page.emulateMedia({ forcedColors: "none" });
		const darkMetrics = await page.evaluate(() => {
			const count = document.querySelector<HTMLElement>(".gx-track-panel-count");
			const input = document.querySelector<HTMLElement>(".gx-track-panel-tools .bp6-input");
			const list = document.querySelector<HTMLElement>(".gx-track-panel-scroll");
			if (!count || !input || !list) throw new Error("Missing dark frame elements");
			const countStyle = getComputedStyle(count);
			return {
				countOutline: `${countStyle.outlineStyle} ${countStyle.outlineWidth}`,
				searchBg: getComputedStyle(input).backgroundColor,
				listBg: getComputedStyle(list).backgroundColor,
			};
		});
		expect(darkMetrics.countOutline).toBe("none 0px");
		expect(darkMetrics.searchBg).toBe("rgb(49, 53, 62)");
		expect(darkMetrics.listBg).toBe("rgb(40, 45, 52)");
	} finally {
		await browser.close();
	}
}, 240_000);
