import { expect, test } from "bun:test";
import { chromium } from "playwright";

const css = await Bun.file(new URL("../../web/gotham/logx.css", import.meta.url)).text();
const sharedCss = await Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text();

test("stock column labels remain visible while rows scroll", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${css}</style><style>.gx-lx-table {height: 180px} th, td {padding: 8px} table {border-collapse: collapse} :root {--gx-bg-panel: #252a31}</style></head><body class="bp6-dark"><div class="gx-lx-table"><table><thead><tr><th>Store</th><th>On hand</th></tr></thead><tbody>${Array.from({ length: 40 }, (_, i) => `<tr><td>Store ${i}</td><td>${i}</td></tr>`).join("")}</tbody></table></div></body></html>`);
		const header = page.locator("th", { hasText: /^Store$/ });
		const before = await header.boundingBox();
		await page.locator(".gx-lx-table").evaluate((element) => {
			element.scrollTop = 500;
		});
		const after = await header.boundingBox();
		expect(before).not.toBeNull();
		expect(after).not.toBeNull();
		expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2);
		expect(await header.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(37, 42, 49)");
	} finally {
		await browser.close();
	}
});

test("long shipment ids stay inside the card text area", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${sharedCss}${css}</style></head><body class="bp6-dark"><button class="gx-wb-card gx-lx-card" style="width:232px"><span class="gx-wb-cardicon" style="width:30px;height:30px"></span><span class="gx-wb-card-body"><span class="gx-wb-card-title"><span class="gx-wb-id">#${"123456789".repeat(20)}</span><span class="gx-wb-slash">/</span><span class="gx-wb-name">Product</span></span></span><span class="gx-lx-flag">Late</span></button></body></html>`);
		const id = await page.locator(".gx-wb-id").boundingBox();
		const flag = await page.locator(".gx-lx-flag").boundingBox();
		expect(id).not.toBeNull();
		expect(flag).not.toBeNull();
		expect((id?.x ?? 0) + (id?.width ?? 0)).toBeLessThan(flag?.x ?? 0);
		expect(await page.locator(".gx-wb-id").evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
		expect(await page.getByRole("button", { name: `#${"123456789".repeat(20)} / Product Late`, exact: true }).count()).toBe(1);
	} finally {
		await browser.close();
	}
});

test("shipment status badges retain text contrast on hover and selection", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${sharedCss}${css}</style></head><body class="bp6-dark"><button class="gx-wb-card gx-lx-card"><span class="gx-lx-flag">On time</span><span class="gx-lx-flag gx-lx-late">Late</span><span class="gx-lx-flag gx-lx-unknown">Due unknown</span></button></body></html>`);
		const card = page.locator(".gx-lx-card");
		const ratios = async () => page.locator(".gx-lx-flag").evaluateAll((badges) => badges.map((badge) => {
			const parse = (color: string) => color.match(/[\d.]+/g)?.map(Number) ?? [];
			const fg = parse(getComputedStyle(badge).color);
			const overlay = parse(getComputedStyle(badge).backgroundColor);
			const base = parse(getComputedStyle(badge.parentElement as HTMLElement).backgroundColor);
			const composite = overlay.slice(0, 3).map((value, i) => value * (overlay[3] ?? 1) + base[i] * (1 - (overlay[3] ?? 1)));
			const luminance = (rgb: number[]) => rgb.map((value) => value / 255).map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
			const a = luminance(fg.slice(0, 3));
			const b = luminance(composite);
			return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
		}));
		for (const ratio of await ratios()) expect(ratio).toBeGreaterThanOrEqual(4.5);
		await card.hover();
		await page.waitForTimeout(200);
		for (const ratio of await ratios()) expect(ratio).toBeGreaterThanOrEqual(4.5);
		await card.evaluate((element) => element.classList.add("gx-on"));
		await page.waitForTimeout(200);
		for (const ratio of await ratios()) expect(ratio).toBeGreaterThanOrEqual(4.5);
	} finally {
		await browser.close();
	}
});

test("store identifiers remain readable on default and selected rows", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${sharedCss}${css}</style></head><body class="bp6-dark"><div class="gx-lx-side"><button class="gx-lx-store-row"><span class="gx-lx-store-id">#123</span></button></div></body></html>`);
		const row = page.locator(".gx-lx-store-row");
		const contrast = () => page.locator(".gx-lx-store-id").evaluate((element) => {
			const parse = (value: string) => value.match(/[\d.]+/g)?.map(Number) ?? [];
			const foreground = parse(getComputedStyle(element).color);
			const background = parse(getComputedStyle(element.parentElement?.parentElement as HTMLElement).backgroundColor);
			const overlay = parse(getComputedStyle(element.parentElement as HTMLElement).backgroundColor);
			const composite = background.slice(0, 3).map((value, i) => value * (1 - (overlay[3] ?? 1)) + overlay[i] * (overlay[3] ?? 1));
			const luminance = (rgb: number[]) => rgb.slice(0, 3).map((value) => value / 255).map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
			const a = luminance(foreground);
			const b = luminance(composite);
			return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
		});
		expect(await contrast()).toBeGreaterThanOrEqual(4.5);
		await row.hover();
		await page.waitForTimeout(200);
		expect(await contrast()).toBeGreaterThanOrEqual(4.5);
		await row.evaluate((element) => element.classList.add("gx-lx-store-row-active"));
		await page.waitForTimeout(200);
		expect(await contrast()).toBeGreaterThanOrEqual(4.5);
	} finally {
		await browser.close();
	}
});

test("store low-stock badges remain readable on hovered and selected rows", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const blueprint = await Bun.file(require.resolve("@blueprintjs/core/lib/css/blueprint.css")).text();
		await page.setContent(`<html class="bp6-dark"><head><style>${blueprint}${sharedCss}${css}</style></head><body class="bp6-dark"><div class="gx-lx-side"><button class="gx-plain gx-lx-store-row"><span class="bp6-tag bp6-minimal bp6-intent-danger">17 low</span></button></div></body></html>`);
		const row = page.locator(".gx-lx-store-row");
		const contrast = () => page.locator(".bp6-tag").evaluate((element) => {
			const context = document.createElement("canvas").getContext("2d");
			if (!context) throw new Error("Canvas unavailable");
			const parse = (value: string) => {
				context.clearRect(0, 0, 1, 1);
				context.fillStyle = value;
				context.fillRect(0, 0, 1, 1);
				return Array.from(context.getImageData(0, 0, 1, 1).data);
			};
			const composite = (base: number[], overlay: number[]) => base.slice(0, 3).map((value, i) => value * (1 - overlay[3] / 255) + overlay[i] * overlay[3] / 255);
			const foreground = parse(getComputedStyle(element).color);
			const aside = parse(getComputedStyle(element.parentElement?.parentElement as HTMLElement).backgroundColor);
			const row = parse(getComputedStyle(element.parentElement as HTMLElement).backgroundColor);
			const background = composite(composite(aside, row), parse(getComputedStyle(element).backgroundColor));
			const luminance = (rgb: number[]) => rgb.slice(0, 3).map((value) => value / 255).map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
			const a = luminance(foreground);
			const b = luminance(background);
			return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
		});
		await page.mouse.move(1000, 700);
		expect(await contrast()).toBeGreaterThanOrEqual(4.5);
		await row.hover();
		await page.waitForTimeout(200);
		expect(await contrast()).toBeGreaterThanOrEqual(4.5);
		await row.evaluate((element) => element.classList.add("gx-lx-store-row-active"));
		await page.waitForTimeout(200);
		expect(await contrast()).toBeGreaterThanOrEqual(4.5);
	} finally {
		await browser.close();
	}
});

test("long stock product names keep numeric columns inside the table", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-lx-table" style="width:600px"><table><thead><tr><th>Product</th><th>On hand</th><th>Status</th></tr></thead><tbody><tr><td>${"Product".repeat(80)}</td><td>40</td><td>OK</td></tr></tbody></table></div></body></html>`);
		const width = await page.locator(".gx-lx-table").evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
		expect(width.scroll).toBe(width.client);
	} finally {
		await browser.close();
	}
});

test("long order titles keep the close button inside the detail pane", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-lx-side"><div class="gx-lx-detail"><div class="gx-lx-detail-title"><span>Icon</span>Order #${"123456789".repeat(30)}<span class="gx-lx-spacer"></span><button aria-label="Close details">Close</button></div></div></div></body></html>`);
		const pane = await page.locator(".gx-lx-side").evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
		const close = await page.getByRole("button", { name: "Close details" }).boundingBox();
		const side = await page.locator(".gx-lx-side").boundingBox();
		expect(pane.scroll).toBe(pane.client);
		expect(close).not.toBeNull();
		expect((close?.x ?? 0) + (close?.width ?? 0)).toBeLessThanOrEqual((side?.x ?? 0) + (side?.width ?? 0));
	} finally {
		await browser.close();
	}
});

test("long store names keep low-stock tags inside the stores aside", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-lx-side"><div class="gx-lx-stores"><button class="gx-lx-store-row"><span class="bp6-button-text"><span>Icon</span><span class="gx-lx-store-name">${"LongCity".repeat(30)}</span><small class="gx-lx-store-id">#${"9999".repeat(20)}</small><span class="gx-lx-spacer"></span><span class="bp6-tag">4 low</span></span></button></div></div></body></html>`);
		const pane = await page.locator(".gx-lx-side").evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
		const tag = await page.locator(".bp6-tag").boundingBox();
		const side = await page.locator(".gx-lx-side").boundingBox();
		expect(pane.scroll).toBe(pane.client);
		expect(tag).not.toBeNull();
		expect((tag?.x ?? 0) + (tag?.width ?? 0)).toBeLessThanOrEqual((side?.x ?? 0) + (side?.width ?? 0));
	} finally {
		await browser.close();
	}
});

test("large low-stock counts stay inside the stores aside", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${sharedCss}${css}</style></head><body class="bp6-dark"><div class="gx-lx-side"><div class="gx-lx-stores"><button class="gx-plain gx-lx-store-row"><span class="bp6-button-text"><span class="gx-lx-store-name">City</span><small class="gx-lx-store-id">#id</small><span class="gx-lx-spacer"></span><span class="bp6-tag bp6-minimal bp6-intent-danger">${"9".repeat(100)} low</span></span></button></div></div></body></html>`);
		const pane = await page.locator(".gx-lx-side").evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
		const tag = await page.locator(".bp6-tag").evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
		expect(pane.scroll).toBe(pane.client);
		expect(tag.scroll).toBeGreaterThan(tag.client);
	} finally {
		await browser.close();
	}
});

test("long store group headings keep shipment counts inside the column", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${sharedCss}${css}</style></head><body class="bp6-dark"><div style="width:250px"><div class="gx-wb-group-head gx-lx-group-head"><span>Icon</span><span class="gx-wb-group-label">${"City".repeat(80)}</span><span class="gx-wb-tag">12</span></div></div></body></html>`);
		const heading = await page.locator(".gx-lx-group-head").evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
		const count = await page.locator(".gx-wb-tag").boundingBox();
		const group = await page.locator(".gx-lx-group-head").boundingBox();
		expect(heading.scroll).toBe(heading.client);
		expect(count).not.toBeNull();
		expect((count?.x ?? 0) + (count?.width ?? 0)).toBeLessThanOrEqual((group?.x ?? 0) + (group?.width ?? 0));
	} finally {
		await browser.close();
	}
});

test("noninteractive group headings remain opaque on hover over scrolling cards", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${sharedCss}${css}</style></head><body class="bp6-dark"><div class="gx-wb-col" style="height:140px"><div class="gx-wb-col-scroll"><div class="gx-wb-group-head gx-lx-group-head">Lisbon<span class="gx-wb-tag">3</span></div><div style="height:240px;background:#e76a6e"></div></div></div></body></html>`);
		const head = page.locator(".gx-lx-group-head");
		await page.locator(".gx-wb-col-scroll").evaluate((element) => { element.scrollTop = 40; });
		await page.mouse.move(1000, 700);
		const before = await head.evaluate((element) => getComputedStyle(element).backgroundColor);
		await head.hover();
		const after = await head.evaluate((element) => getComputedStyle(element).backgroundColor);
		expect(before).toBe("rgb(37, 41, 50)");
		expect(after).toBe(before);
		expect(await head.evaluate((element) => getComputedStyle(element).cursor)).toBe("default");
	} finally {
		await browser.close();
	}
});

test("large pipeline counts stay inside column and group headers", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${sharedCss}${css}</style></head><body class="bp6-dark"><div class="gx-lx gx-wb"><div style="width:250px"><header class="gx-wb-col-head"><span class="gx-wb-diamond"></span><span class="gx-wb-col-title">Ordered</span><span class="gx-wb-tag bp6-tag bp6-round bp6-minimal">${"9".repeat(80)}</span></header><div class="gx-wb-group-head gx-lx-group-head"><span>Icon</span><span class="gx-wb-group-label">Lisbon</span><span class="gx-wb-tag bp6-tag bp6-round bp6-minimal">${"8".repeat(80)}</span></div></div></div></body></html>`);
		for (const selector of [".gx-wb-col-head", ".gx-lx-group-head"]) {
			const size = await page.locator(selector).evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
			expect(size.scroll).toBe(size.client);
		}
		expect(await page.locator(".gx-wb-tag").first().evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
	} finally {
		await browser.close();
	}
});

test("map zoom controls clear the legend at short viewport sizes", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const blueprint = await Bun.file(require.resolve("@blueprintjs/core/lib/css/blueprint.css")).text();
		await page.setContent(`<html class="bp6-dark"><head><style>${blueprint}${sharedCss}${css}</style></head><body class="bp6-dark"><div class="gx-lx-map" style="height:160px"><div class="gx-map-ui"><div class="gx-lx-map-controls"><button class="bp6-button">+</button><button class="bp6-button">−</button><button class="bp6-button">⌂</button></div></div><div class="gx-lx-legend"><span><i></i>Store</span><span><i></i>Store with low stock</span><span><i></i>In transit</span></div></div></body></html>`);
		const controls = page.locator(".gx-lx-map-controls");
		const legend = page.locator(".gx-lx-legend");
		for (const width of [200, 240, 320]) {
			await page.setViewportSize({ width, height: 200 });
			const controlBox = await controls.boundingBox();
			const legendBox = await legend.boundingBox();
			if (!controlBox || !legendBox) throw new Error("Map controls and legend must be visible");
			expect(controlBox.y + controlBox.height).toBeLessThan(legendBox.y);
			expect(controlBox.x).toBeGreaterThanOrEqual(0);
		}
		await page.setViewportSize({ width: 1280, height: 800 });
		expect(await controls.evaluate((element) => getComputedStyle(element).flexDirection)).toBe("column");
	} finally {
		await browser.close();
	}
});

test("long map city labels use compact visible text and retain the full label", async () => {
	const source = await Bun.file(new URL("../../web/gotham/logx.tsx", import.meta.url)).text();
	expect(source).toContain('<text y={-14} aria-label={String(s.city)}>');
	expect(source).toContain("<title>{String(s.city)}</title>");
	expect(source).toContain("{mapStoreLabel(s.city)}");
});

test("long order details wrap inside the side pane", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-lx-side"><div class="gx-lx-detail"><dl><dt>Product</dt><dd>${"Shipment".repeat(60)}</dd></dl></div></div></body></html>`);
		const size = await page.locator(".gx-lx-side").evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
		expect(size.scroll).toBe(size.client);
	} finally {
		await browser.close();
	}
});
