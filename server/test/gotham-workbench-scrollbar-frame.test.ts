import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;

test("paints the board scrollbar as the native 4px track below the stage columns", async () => {
	const css = await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const columns = Array.from({ length: 8 }, (_, index) => `<fieldset class="gx-wb-col"><div class="gx-wb-col-head">Stage ${index}</div></fieldset>`).join("");
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1000, height: 400 }, deviceScaleFactor: 1 });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark" style="margin:0"><div class="gx-wb" style="height:400px;display:flex;flex-direction:column"><div class="gx-wb-body"><div class="gx-wb-columns">${columns}</div></div></div><div class="gx-wb gx-lx" style="height:200px"><div class="gx-wb-columns" id="lx">${columns}</div></div></body></html>`);
		const frame = await page.locator(".gx-wb:not(.gx-lx) .gx-wb-columns").evaluate((element) => ({ gutter: element.offsetHeight - element.clientHeight, width: element.scrollWidth > element.clientWidth, bottom: element.getBoundingClientRect().bottom }));
		expect(frame.width).toBe(true);
		expect(frame.gutter).toBe(4);
		const shot = await page.screenshot({ clip: { x: 0, y: frame.bottom - 4, width: 1000, height: 4 } });
		const { PNG } = await import("pngjs");
		const png = PNG.sync.read(shot);
		const pixel = (x: number, y: number) => Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3));
		expect(pixel(20, 1)).toEqual([40, 46, 54]);
		expect(pixel(990, 1)).toEqual([17, 20, 24]);
		const logx = await page.locator("#lx").evaluate((element) => element.offsetHeight - element.clientHeight);
		expect(logx).not.toBe(4);
	} finally {
		await browser.close();
	}
}, 60_000);

test("uses the native 30px priority heading pitch on Workbench and keeps LogX at 36px", async () => {
	const css = await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const head = `<button class="gx-wb-group-head"><span class="gx-wb-group-label">Priority 1</span></button>`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-wb"><div class="gx-wb-col"><div class="gx-wb-col-scroll" id="wb">${head}</div></div></div><div class="gx-wb gx-lx"><div class="gx-wb-col"><div class="gx-wb-col-scroll" id="lx">${head}</div></div></div></body></html>`);
		const height = (id: string) => page.locator(`#${id} .gx-wb-group-head`).evaluate((element) => element.getBoundingClientRect().height);
		expect(await height("wb")).toBe(30);
		expect(await height("lx")).toBe(36);
	} finally {
		await browser.close();
	}
}, 60_000);

test("keeps the board scrollbar thumb distinct from its track in forced colors", async () => {
	const css = await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const columns = Array.from({ length: 8 }, (_, index) => `<fieldset class="gx-wb-col"><div class="gx-wb-col-head">Stage ${index}</div></fieldset>`).join("");
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1000, height: 400 }, forcedColors: "active" });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark" style="margin:0"><div class="gx-wb" style="height:400px;display:flex;flex-direction:column"><div class="gx-wb-body"><div class="gx-wb-columns">${columns}</div></div></div></body></html>`);
		const bottom = await page.locator(".gx-wb-columns").evaluate((element) => element.getBoundingClientRect().bottom);
		const { PNG } = await import("pngjs");
		const png = PNG.sync.read(await page.screenshot({ clip: { x: 0, y: bottom - 4, width: 1000, height: 4 } }));
		const pixel = (x: number) => Array.from(png.data.subarray((2 * png.width + x) * 4, (2 * png.width + x) * 4 + 3));
		expect(pixel(20)).not.toEqual(pixel(990));
	} finally {
		await browser.close();
	}
}, 60_000);

test("shows the native plain stage count and reveals stage options on hover or keyboard focus", async () => {
	const css = await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const head = `<header class="gx-wb-col-head"><span class="gx-wb-col-title">Intake</span><span class="bp6-tag bp6-minimal bp6-round gx-wb-tag">3</span><button class="gx-wb-icon" data-stage-options="intake" aria-label="Intake options">o</button></header>`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 300 } });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><button id="before">before</button><div class="gx-wb"><div class="gx-wb-col" id="wb">${head}</div></div><div class="gx-wb gx-lx"><div class="gx-wb-col" id="lx">${head}</div></div></body></html>`);
		const style = (selector: string) => page.locator(selector).evaluate((element) => ({ background: getComputedStyle(element).backgroundColor, color: getComputedStyle(element).color, size: getComputedStyle(element).fontSize, opacity: getComputedStyle(element).opacity }));
		expect(await style("#wb .gx-wb-tag")).toMatchObject({ background: "rgba(0, 0, 0, 0)", color: "rgb(246, 247, 249)", size: "12px" });
		expect((await style("#lx .gx-wb-tag")).background).toBe("rgb(56, 62, 71)");
		await page.mouse.move(790, 290);
		expect((await style("#wb [data-stage-options]")).opacity).toBe("0");
		expect((await style("#lx [data-stage-options]")).opacity).toBe("1");
		await page.locator("#wb .gx-wb-col-head").hover();
		expect((await style("#wb [data-stage-options]")).opacity).toBe("1");
		await page.mouse.move(790, 290);
		await page.locator("#before").focus();
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Intake options");
		expect((await style("#wb [data-stage-options]")).opacity).toBe("1");
		await page.locator("#before").focus();
		await page.locator("#wb [data-stage-options]").evaluate((element) => element.setAttribute("aria-expanded", "true"));
		expect((await style("#wb [data-stage-options]")).opacity).toBe("1");
		await page.locator("#wb [data-stage-options]").evaluate((element) => element.setAttribute("aria-expanded", "false"));
		expect((await style("#wb [data-stage-options]")).opacity).toBe("0");
		await page.emulateMedia({ forcedColors: "active" });
		expect((await style("#wb [data-stage-options]")).opacity).toBe("1");
	} finally {
		await browser.close();
	}
}, 60_000);

test("places the stage diamond and title at the native header offsets", async () => {
	const css = await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const head = `<header class="gx-wb-col-head"><span class="gx-wb-diamond" style="background:#4c90f0;width:10px;height:10px"></span><span class="gx-wb-col-title">Intake</span></header>`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 300 }, deviceScaleFactor: 1.5 });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark" style="margin:0"><div class="gx-wb"><div class="gx-wb-col" id="wb" style="width:296px">${head}</div></div><div class="gx-wb gx-lx"><div class="gx-wb-col" id="lx" style="width:296px">${head}</div></div></body></html>`);
		const bounds = (id: string) => page.locator(`#${id}`).evaluate((column) => {
			const left = column.getBoundingClientRect().left;
			const diamond = column.querySelector(".gx-wb-diamond")?.getBoundingClientRect();
			const title = column.querySelector(".gx-wb-col-title")?.getBoundingClientRect();
			if (!diamond || !title) throw new Error("missing header parts");
			return { diamond: diamond.left - left, width: diamond.width, title: title.left - left };
		});
		const wb = await bounds("wb");
		expect(wb.diamond).toBe(11);
		expect(wb.width).toBeCloseTo(7, 0);
		expect(wb.title).toBe(26);
		expect((await bounds("lx")).title).toBeGreaterThan(30);
	} finally {
		await browser.close();
	}
}, 60_000);

test("draws Workbench toolbar controls 24px tall as in the native still and leaves LogX alone", async () => {
	const css = await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const tools = `<div class="gx-wb-toolbar"><button class="gx-wb-btn gx-bordered">Priority</button><button class="gx-wb-btn gx-wb-map">Map</button><div class="gx-wb-seg"><button>a</button><button class="gx-on">b</button></div><button class="gx-wb-drop">Sort</button></div>`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 300 } });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-wb" id="wb">${tools}</div><div class="gx-wb gx-lx" id="lx">${tools}</div></body></html>`);
		const heights = (id: string) => page.locator(`#${id} .gx-wb-toolbar > *, #${id} .gx-wb-seg button`).evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
		expect((await heights("wb")).every((height) => height === 24 || height === 26)).toBe(true);
		expect(await heights("wb")).toContain(24);
		expect((await heights("lx")).some((height) => height > 28)).toBe(true);
	} finally {
		await browser.close();
	}
}, 60_000);
