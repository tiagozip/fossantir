import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright";

let browser: Browser;
let styles = "";

beforeAll(async () => {
	const [blueprint, gotham, inbox, font, launched] = await Promise.all([
		Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text(),
		Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text(),
		Bun.file(`${import.meta.dir}/../../web/gotham/inbox.css`).text(),
		Bun.file(`${import.meta.dir}/../../bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2`).arrayBuffer(),
		chromium.launch(),
	]);
	browser = launched;
	const fontUrl = `data:font/woff2;base64,${Buffer.from(font).toString("base64")}`;
	styles = `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:400;src:url(${fontUrl}) format("woff2")}${blueprint}\n${gotham}\n${inbox}`;
}, 240_000);

afterAll(async () => {
	await browser?.close();
});

test("keeps From/Feed at 40px while preventing Markings labels from overlapping their values", async () => {
	const page = await browser.newPage({ viewport: { width: 660, height: 400 }, deviceScaleFactor: 1 });
	try {
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${styles}</style></head><body class="bp6-dark"><div class="gx-ib"><section class="gx-ib-detail"><div class="gx-ib-body" id="plain"><dl><dt>From:</dt><dd>Facilities</dd><dt>Feed:</dt><dd>Workbench</dd></dl></div><div class="gx-ib-body" id="marked"><dl><dt>From:</dt><dd>External</dd><dt>Feed:</dt><dd>External alerts</dd><dt>Markings:</dt><dd>ORG//INTERNAL//LONG_MARKING_IDENTIFIER_0123456789</dd></dl></div></section></div></body></html>`);
		await page.evaluate(() => document.fonts.ready.then(() => undefined));
		const plain = await page.locator("#plain dl").evaluate((dl) => {
			const dt = dl.querySelector("dt")?.getBoundingClientRect();
			const dd = dl.querySelector("dd")?.getBoundingClientRect();
			if (!dt || !dd) throw new Error("Plain metadata row missing");
			return { dtWidth: Math.round(dt.width), gap: Math.round(dd.left - dt.right) };
		});
		expect(plain).toEqual({ dtWidth: 40, gap: 8 });
		const marked = await page.locator("#marked dl").evaluate((dl) => {
			const markingsDt = dl.querySelectorAll("dt")[2];
			const markingsDd = dl.querySelectorAll("dd")[2];
			if (!markingsDt || !markingsDd) throw new Error("Markings metadata row missing");
			const range = document.createRange();
			range.selectNodeContents(markingsDt);
			const ink = range.getBoundingClientRect();
			const box = markingsDt.getBoundingClientRect();
			const value = markingsDd.getBoundingClientRect();
			return {
				scrollWidth: Math.ceil(markingsDt.scrollWidth),
				clientWidth: Math.floor(markingsDt.clientWidth),
				inkRight: Math.ceil(ink.right),
				boxRight: Math.floor(box.right),
				valueLeft: Math.floor(value.left),
			};
		});
		expect(marked.scrollWidth).toBeLessThanOrEqual(marked.clientWidth);
		expect(marked.inkRight).toBeLessThanOrEqual(marked.boxRight);
		expect(marked.inkRight + 8).toBeLessThanOrEqual(marked.valueLeft);
		await page.setViewportSize({ width: 200, height: 400 });
		const narrow = await page.locator("#marked").evaluate((body) => ({ scrollWidth: body.scrollWidth, clientWidth: body.clientWidth }));
		expect(narrow.scrollWidth).toBeLessThanOrEqual(narrow.clientWidth);
	} finally {
		await page.close();
	}
}, 240_000);

test("start-aligns watch property-change column and row headers with their value cells", async () => {
	const page = await browser.newPage({ viewport: { width: 660, height: 400 }, deviceScaleFactor: 1 });
	try {
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${styles}</style></head><body class="bp6-dark"><div class="gx-ib"><section class="gx-ib-detail"><div class="gx-ib-body"><table class="gx-ib-watch-changes" aria-label="Property changes"><thead><tr><th scope="col">Property</th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody><tr><th scope="row">City</th><td><del>Harbor east</del></td><td><ins>Harbor west</ins></td></tr></tbody></table></div></section></div></body></html>`);
		await page.evaluate(() => document.fonts.ready.then(() => undefined));
		const alignments = await page.locator(".gx-ib-watch-changes th").evaluateAll((cells) => cells.map((cell) => getComputedStyle(cell).textAlign));
		expect(alignments).toEqual(["start", "start", "start", "start"]);
		const edges = await page.locator(".gx-ib-watch-changes").evaluate((table) => {
			const leftOf = (node: Element | null) => {
				if (!node) throw new Error("Missing table cell");
				const range = document.createRange();
				range.selectNodeContents(node);
				return Math.round(range.getBoundingClientRect().left);
			};
			return {
				beforeHeader: leftOf(table.querySelectorAll("thead th")[1] ?? null),
				beforeCell: leftOf(table.querySelector("tbody td:nth-of-type(1)")),
				afterHeader: leftOf(table.querySelectorAll("thead th")[2] ?? null),
				afterCell: leftOf(table.querySelector("tbody td:nth-of-type(2)")),
			};
		});
		expect(Math.abs(edges.beforeHeader - edges.beforeCell)).toBeLessThanOrEqual(1);
		expect(Math.abs(edges.afterHeader - edges.afterCell)).toBeLessThanOrEqual(1);
	} finally {
		await page.close();
	}
}, 240_000);
