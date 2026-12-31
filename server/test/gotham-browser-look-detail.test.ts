import { expect, test } from "bun:test";

const { chromium } = await import(
	process.env.PLAYWRIGHT_MODULE ?? "playwright"
);

test("keeps document lines and paragraph breaks on the reader's 20px grid", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const css = await Bun.file(
			new URL("../../web/gotham/browser.css", import.meta.url),
		).text();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-br"><div class="gx-br-body"><span id="first">First line</span>\n<span id="second">Second line</span>\n\n<span id="paragraph">Next paragraph</span></div></div></body></html>`);
		const measured = await page.evaluate(() => {
			const top = (id: string) =>
				document.getElementById(id)?.getBoundingClientRect().top ?? 0;
			const body = document.querySelector(".gx-br-body");
			if (!body) throw new Error("Missing reader body");
			const style = getComputedStyle(body);
			return {
				line: top("second") - top("first"),
				paragraph: top("paragraph") - top("second"),
				lineHeight: style.lineHeight,
				fontSize: style.fontSize,
				whiteSpace: style.whiteSpace,
			};
		});
		expect(measured).toEqual({
			line: 20,
			paragraph: 40,
			lineHeight: "20px",
			fontSize: "14px",
			whiteSpace: "pre-wrap",
		});
	} finally {
		await browser.close();
	}
});

test("uses a light divider and readable text on compact Browser card headers", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const css = await Bun.file(new URL("../../web/gotham/browser.css", import.meta.url)).text();
		const blueprint = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		const shared = await Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}${shared}${css}</style></head><body class="bp6-dark"><main class="gx-br"><section class="gx-br-card"><header class="gx-br-card-head"><svg class="gx-icon" width="16" height="16"><path fill="#8abbff" d="M0 0h16v16H0z" /></svg><span class="gx-br-card-title">Links</span><span class="gx-br-card-sum">2 objects</span></header></section></main></body></html>`);
		const cardBorder = await page.locator(".gx-br-card").evaluate((card) => {
			const style = getComputedStyle(card);
			return [style.borderTopColor, style.borderTopWidth];
		});
		expect(cardBorder).toEqual(["rgb(227, 227, 229)", "1px"]);
		const rule = await page.locator(".gx-br-card-head").evaluate((header) => {
			const style = getComputedStyle(header);
			return [style.borderBottomColor, style.borderBottomWidth, style.height];
		});
		expect(rule).toEqual(["rgb(232, 232, 232)", "1px", "28px"]);
		for (const selector of [".gx-br-card-title", ".gx-br-card-sum", ".gx-br-card-head > .gx-icon path"]) {
			const contrast = await page.locator(selector).evaluate((label) => {
				const luminance = (color: string) => {
					const channels = color.match(/\d+/g)?.slice(0, 3).map((value) => Number(value) / 255);
					if (!channels || channels.length !== 3) throw new Error(`Expected RGB, got ${color}`);
					return channels.reduce((sum, channel, index) => sum + [0.2126, 0.7152, 0.0722][index] * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4), 0);
				};
				const card = label.closest(".gx-br-card");
				if (!card) throw new Error("Missing card");
				const foreground = luminance(label instanceof SVGPathElement ? getComputedStyle(label).fill : getComputedStyle(label).color);
				const background = luminance(getComputedStyle(card).backgroundColor);
				return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
			});
			expect(contrast).toBeGreaterThanOrEqual(4.5);
		}
	} finally {
		await browser.close();
	}
});

test("uses compact link card headers and fits three object lanes without narrow overflow", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const css = await Bun.file(new URL("../../web/gotham/browser.css", import.meta.url)).text();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>*{box-sizing:border-box}${css}</style></head><body class="bp6-dark"><div style="width:387px" class="gx-br-card"><div class="gx-br-card-head"><span class="gx-br-card-title">Links</span><span class="gx-br-card-sum">3 objects</span></div><div class="gx-br-card-body"><button class="bp6-button gx-br-group-head">Organization (5)</button><div class="gx-br-grid"><span>First</span><span>Second</span><span>Third</span></div></div><div class="gx-br-card-foot"><button class="bp6-button gx-br-viewall"><span>View all 3</span><span class="bp6-icon">→</span></button></div></div></body></html>`);
		const measure = () => page.evaluate(() => {
			const card = document.querySelector<HTMLElement>(".gx-br-card");
			const head = document.querySelector(".gx-br-card-head");
			const grid = document.querySelector(".gx-br-grid");
			const group = document.querySelector(".gx-br-group-head");
			if (!card || !head || !grid || !group) throw new Error("Missing link card");
			return {
				height: head.getBoundingClientRect().height,
				color: getComputedStyle(card).backgroundColor,
				lanes: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
				overflow: grid.scrollWidth > grid.clientWidth,
				group: getComputedStyle(group).color,
				footer: document.querySelector(".gx-br-viewall") ? getComputedStyle(document.querySelector(".gx-br-viewall") as Element).color : "",
			};
		});
		expect(await measure()).toEqual({ height: 28, color: "rgb(37, 41, 50)", lanes: 3, overflow: false, group: "rgb(217, 221, 226)", footer: "rgb(145, 167, 200)" });
		await page.locator(".gx-br-card").evaluate((el) => { (el as HTMLElement).style.width = "90px"; });
		expect(await measure()).toEqual({ height: 28, color: "rgb(37, 41, 50)", lanes: 1, overflow: false, group: "rgb(217, 221, 226)", footer: "rgb(145, 167, 200)" });
	} finally {
		await browser.close();
	}
});
