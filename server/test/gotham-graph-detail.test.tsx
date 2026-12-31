import { expect, test } from "bun:test";
import { Button, Checkbox, HTMLTable, InputGroup } from "@blueprintjs/core";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { loadGraphDetailFonts } from "./graph-detail-fonts";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
const root = new URL("../../", import.meta.url);

test("keeps histogram labels, icons, counts and bars compact without losing long labels", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		const styles = await Promise.all([
			"node_modules/@blueprintjs/core/lib/css/blueprint.css",
			"web/gotham/gotham.css",
			"web/gotham/graph.css",
		].map((path) => Bun.file(new URL(path, root)).text()));
		const label = "Coastal restoration site with an unusually long display name";
		const rows = renderToStaticMarkup(
			<div className="gg-graph">
				<aside style={{ width: 258 }}>
					<div className="gg-find">
						<InputGroup small placeholder="Find artifacts, objects and links…" aria-label="Find objects to add" leftIcon={<span className="bp6-icon"><svg width="16" height="16" aria-hidden="true" /></span>} />
						<Button variant="minimal" size="small" icon={<span className="bp6-icon"><svg width="16" height="16" aria-hidden="true" /></span>} aria-label="Collapse search" />
					</div>
					<div className="gg-toolbar"><span className="gg-chip" style={{ background: "#8f99a8" }} /></div>
					<div className="gg-group">
						<span className="gg-group-label">Node styling</span>
						<div className="gg-group-items">
							<Button variant="minimal" size="small" className="gg-drop" aria-label="Node size" endIcon={<span className="bp6-icon bp6-icon-caret-down"><svg width="16" height="16" aria-hidden="true" /></span>}>
								<span className="gg-num">4</span>
							</Button>
						</div>
					</div>
					<div className="gg-chart" style={{ height: 60 }}>
						<div className="gg-count-axis"><div className="gg-count-grid"><span>0</span></div><div className="gg-count-grid"><span>5</span></div></div>
						<div className="gg-col"><div className="gg-stack" /><span className="gg-tick">1960</span></div>
						<div className="gg-col"><div className="gg-stack" /><span className="gg-tick" /></div>
					</div>
					<div className="gg-legend" style={{ width: 160 }}>
						<Checkbox defaultChecked>
							<span className="gg-legend-label">{label}</span>
							<span className="gg-chip" />
						</Checkbox>
					</div>
					<div className="gg-panel-scroll gg-selection-detail" style={{ width: 180 }}>
						<div className="gx-prop"><dt>{"Watershed identifier".repeat(4)}</dt><dd>Watershed 9</dd></div>
					</div>
					<ul className="gg-log">
						<li><span>{"failedsource".repeat(30)}</span><time className="gg-sub">{"AlexandriaMontgomery".repeat(6)}, 10:25</time></li>
					</ul>
					<div className="gg-drawer-body" style={{ width: 258 }}>
						<HTMLTable compact interactive className="gg-table">
							<thead><tr><th>Title</th><th>Type</th><th>Links</th></tr></thead>
							<tbody><tr><td>{"longtitle".repeat(50)}</td><td>{"longtype".repeat(20)}</td><td>100</td></tr></tbody>
						</HTMLTable>
					</div>
					<h4 className="gg-heading">Object types</h4>
					<Button variant="minimal" className="gx-plain gg-bucket" aria-expanded={true}>
						<svg className="gx-icon" width="12" height="12" aria-hidden="true" />
						<span className="gg-bucket-label">Objects</span>
						<span className="gg-count">8</span>
					</Button>
					<ul className="gg-rows">
						<li>
							<Button variant="minimal" className="gx-plain gg-row" aria-pressed={true}>
								<svg className="gx-icon" width="16" height="16" aria-hidden="true" />
								<span className="gg-row-label">{label}</span>
								<span className="gg-row-count">125/250</span>
								<span className="gg-bar"><span style={{ width: "50%" }} /></span>
							</Button>
						</li>
					</ul>
				</aside>
			</div>,
		);
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${rows}</body></html>`);
		const loadedFonts = await loadGraphDetailFonts(page);
		expect(loadedFonts).toEqual([
			[{ family: "source-sans-pro", weight: "400", status: "loaded" }],
			[{ family: "source-sans-pro", weight: "600", status: "loaded" }],
			[{ family: "source-sans-pro", weight: "700", status: "loaded" }],
		]);
		const toolbar = await page.locator(".gg-group").evaluate((el) => {
			const button = el.querySelector("button") as HTMLElement;
			const heading = el.querySelector(".gg-group-label") as HTMLElement;
			const caret = el.querySelector(".bp6-icon-caret-down svg") as SVGElement;
			return { height: el.getBoundingClientRect().height, buttonHeight: button.getBoundingClientRect().height, headingSize: getComputedStyle(heading).fontSize, headingLine: getComputedStyle(heading).lineHeight, caretWidth: caret.getBoundingClientRect().width };
		});
		expect(toolbar).toEqual({ height: 41, buttonHeight: 20, headingSize: "11px", headingLine: "12px", caretWidth: 8 });
		expect(await page.locator(".gg-toolbar .gg-chip").evaluate((el) => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height, clip: getComputedStyle(el).clipPath }))).toEqual({ width: 12, height: 12, clip: "inset(1px round 1px)" });
		expect(await page.getByRole("button", { name: "Node size" }).count()).toBe(1);
		const finder = await page.getByRole("textbox", { name: "Find objects to add" }).evaluate((el) => {
			const style = getComputedStyle(el);
			const placeholder = getComputedStyle(el, "::placeholder");
			const icon = el.parentElement?.querySelector("svg")?.getBoundingClientRect();
			return {
				fontSize: style.fontSize,
				paddingLeft: style.paddingLeft,
				paddingRight: style.paddingRight,
				placeholderColor: placeholder.color,
				iconWidth: icon?.width,
				iconHeight: icon?.height,
			};
		});
		expect(finder).toEqual({
			fontSize: "10px",
			paddingLeft: "20px",
			paddingRight: "2px",
			placeholderColor: "rgb(143, 153, 168)",
			iconWidth: 12,
			iconHeight: 12,
		});
		expect(await page.getByRole("button", { name: "Collapse search" }).evaluate((el) => {
			const icon = el.querySelector("svg")?.getBoundingClientRect();
			return { width: el.getBoundingClientRect().width, color: getComputedStyle(el).color, iconWidth: icon?.width, iconHeight: icon?.height };
		})).toEqual({ width: 25, color: "rgb(171, 179, 191)", iconWidth: 12, iconHeight: 12 });
		const finderInput = page.getByRole("textbox", { name: "Find objects to add" });
		await finderInput.focus();
		expect(await finderInput.evaluate((el) => {
			const style = getComputedStyle(el);
			return style.boxShadow !== "none" || (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0);
		})).toBe(true);
		await page.emulateMedia({ forcedColors: "active" });
		expect(await finderInput.evaluate((el) => {
			const style = getComputedStyle(el);
			return style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0;
		})).toBe(true);
		await page.emulateMedia({ forcedColors: "none" });
		await finderInput.blur();
		const grid = page.locator(".gg-count-grid");
		const zero = await grid.first().evaluate((el) => {
			const style = getComputedStyle(el);
			return { height: style.height, paint: style.backgroundImage };
		});
		expect(zero).toEqual({ height: "2px", paint: "linear-gradient(rgb(97, 107, 121) 50%, rgb(114, 122, 136) 50%)" });
		expect(await grid.nth(1).evaluate((el) => getComputedStyle(el).backgroundImage)).not.toBe(zero.paint);
		expect(await page.locator(".gg-stack").first().evaluate((el) => getComputedStyle(el).borderBottomWidth)).toBe("0px");
		const ticks = await page.locator(".gg-tick").evaluateAll((elements) => elements.map((el) => {
			const marker = getComputedStyle(el, "::before");
			const text = getComputedStyle(el);
			return { content: marker.content, width: marker.width, height: marker.height, color: marker.backgroundColor, padding: text.paddingLeft, fontSize: text.fontSize, textColor: text.color };
		}));
		expect(ticks[0]).toEqual({ content: '""', width: "1px", height: "16px", color: "rgb(108, 116, 128)", padding: "4px", fontSize: "11px", textColor: "rgb(138, 145, 155)" });
		expect(ticks[1].content).toBe("none");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			expect(await grid.first().evaluate((el) => {
				const style = getComputedStyle(el);
				return { width: style.borderBottomWidth, kind: style.borderBottomStyle, visible: style.borderBottomColor === getComputedStyle(el.querySelector("span") as HTMLElement).color };
			})).toEqual({ width: "2px", kind: "solid", visible: true });
		}
		await page.emulateMedia({ forcedColors: "none", colorScheme: "light" });
		const legend = await page.locator(".gg-legend label").evaluate((el) => {
			const label = el.querySelector(".gg-legend-label") as HTMLElement;
			const chip = el.querySelector(".gg-chip") as HTMLElement;
			return {
				height: el.getBoundingClientRect().height,
				chipWidth: chip.getBoundingClientRect().width,
				chipHeight: chip.getBoundingClientRect().height,
				chipRadius: getComputedStyle(chip).borderRadius,
				fontSize: getComputedStyle(label).fontSize,
				fontWeight: getComputedStyle(label).fontWeight,
				truncated: label.scrollWidth > label.clientWidth && getComputedStyle(label).textOverflow === "ellipsis",
				contained: chip.getBoundingClientRect().right <= el.getBoundingClientRect().right,
			};
		});
		expect(legend).toEqual({ height: 31, chipWidth: 16, chipHeight: 16, chipRadius: "3px", fontSize: "15px", fontWeight: "400", truncated: true, contained: true });
		expect(await page.locator(".gg-legend .bp6-control-indicator").evaluate((el) => {
			const bounds = el.getBoundingClientRect();
			const style = getComputedStyle(el);
			const check = getComputedStyle(el, "::before");
			return { width: bounds.width, height: bounds.height, radius: style.borderRadius, checkWidth: check.width, checkHeight: check.height };
		})).toEqual({ width: 18, height: 18, radius: "3px", checkWidth: "18px", checkHeight: "18px" });
		await page.locator(".gg-legend").evaluate((el) => { el.style.width = "46px"; });
		const narrowLegend = await page.locator(".gg-legend").evaluate((el) => {
			const chip = el.querySelector(".gg-chip") as HTMLElement;
			const text = el.querySelector(".gg-legend-label") as HTMLElement;
			const indicator = el.querySelector(".bp6-control-indicator") as HTMLElement;
			const bounds = el.getBoundingClientRect();
			return {
				contained: el.scrollWidth <= el.clientWidth && chip.getBoundingClientRect().right <= bounds.right,
				labelVisible: text.getBoundingClientRect().width > 0,
				indicatorVisible: indicator.getBoundingClientRect().left >= bounds.left && indicator.getBoundingClientRect().width === 18,
			};
		});
		expect(narrowLegend).toEqual({ contained: true, labelVisible: true, indicatorVisible: true });
		await page.locator(".gg-legend").evaluate((el) => { el.style.width = "160px"; });
		expect(await page.locator(".gg-selection-detail .gx-prop").evaluate((el) => {
			const label = el.querySelector("dt") as HTMLElement;
			const value = el.querySelector("dd") as HTMLElement;
			return {
				labelWidth: label.getBoundingClientRect().width,
				valueWidth: value.getBoundingClientRect().width,
				labelContained: label.scrollWidth <= label.clientWidth,
				valueContained: value.getBoundingClientRect().right <= el.getBoundingClientRect().right,
			};
		})).toEqual({ labelWidth: 64, valueWidth: 88, labelContained: true, valueContained: true });
		const history = await page.locator(".gg-log li").evaluate((row) => {
			const text = row.querySelector("span") as HTMLElement;
			const time = row.querySelector("time") as HTMLElement;
			const bounds = row.getBoundingClientRect();
			return {
				textContained: text.getBoundingClientRect().right <= time.getBoundingClientRect().left,
				timeContained: time.getBoundingClientRect().right <= bounds.right,
				timeWraps: time.getBoundingClientRect().height > 20 && time.scrollWidth <= time.clientWidth,
				scrollContained: row.scrollWidth <= row.clientWidth,
			};
		});
		expect(history).toEqual({ textContained: true, timeContained: true, timeWraps: true, scrollContained: true });
		const shortTimestamp = await page.locator(".gg-log time").evaluate((el) => {
			el.textContent = "10:25";
			const range = document.createRange();
			range.selectNodeContents(el);
			return range.getClientRects().length;
		});
		expect(shortTimestamp).toBe(1);
		const table = await page.locator(".gg-table").evaluate((el) => {
			const viewport = el.parentElement as HTMLElement;
			return { tableContained: el.getBoundingClientRect().width <= viewport.clientWidth, scrollContained: viewport.scrollWidth <= viewport.clientWidth };
		});
		expect(table).toEqual({ tableContained: true, scrollContained: true });
		const heading = await page.locator(".gg-heading").evaluate((el) => {
			const style = getComputedStyle(el);
			return { fontSize: style.fontSize, transform: style.textTransform, letterSpacing: style.letterSpacing };
		});
		expect(heading).toEqual({ fontSize: "11px", transform: "uppercase", letterSpacing: "normal" });
		expect(await page.locator(".gg-bucket").evaluate((el) => ({ height: el.getBoundingClientRect().height, fontSize: getComputedStyle(el).fontSize, transform: getComputedStyle(el).textTransform }))).toEqual({ height: 20, fontSize: "11px", transform: "uppercase" });
		const bucket = page.locator(".gg-bucket");
		expect(await bucket.getAttribute("aria-expanded")).toBe("true");
		await bucket.focus();
		expect(await bucket.evaluate((el) => ({
			focused: el === document.activeElement,
			inset: Number.parseFloat(getComputedStyle(el).outlineOffset) < 0,
		}))).toEqual({ focused: true, inset: true });
		const selectedRow = page.locator(".gg-row");
		await selectedRow.evaluate((el) => el.classList.add("gg-row-on"));
		await selectedRow.evaluate((el) => { el.style.transition = "none"; });
		expect(await selectedRow.getAttribute("aria-pressed")).toBe("true");
		const selectedBackground = await selectedRow.evaluate((el) => getComputedStyle(el).backgroundColor);
		expect(selectedBackground).toBe("rgb(39, 56, 82)");
		await selectedRow.hover();
		expect(await selectedRow.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(selectedBackground);
		await page.mouse.move(0, 0);
		await selectedRow.evaluate((el) => el.classList.remove("gg-row-on"));
		await page.locator("aside").evaluate((el) => { el.style.width = "180px"; });
		await page.locator(".gg-row-count").evaluate((el) => { el.textContent = "1234567/9876543"; });
		const narrow = await page.locator(".gg-row").evaluate((el) => {
			const count = el.querySelector(".gg-row-count") as HTMLElement;
			const bar = el.querySelector(".gg-bar") as HTMLElement;
			const bounds = el.getBoundingClientRect();
			return { countVisible: count.getBoundingClientRect().right <= bar.getBoundingClientRect().left, barContained: bar.getBoundingClientRect().right <= bounds.right, barWidth: bar.getBoundingClientRect().width };
		});
		expect(narrow.countVisible).toBe(true);
		expect(narrow.barContained).toBe(true);
		expect(narrow.barWidth).toBeGreaterThan(0);
		await page.locator(".gg-row-count").evaluate((el) => { el.textContent = "125/250"; });
		for (const width of [258, 340]) {
			await page.locator("aside").evaluate((el, value) => { el.style.width = `${value}px`; }, width);
			const metrics = await page.locator(".gg-row").evaluate((el) => {
				const label = el.querySelector(".gg-row-label") as HTMLElement;
				const count = el.querySelector(".gg-row-count") as HTMLElement;
				const bar = el.querySelector(".gg-bar") as HTMLElement;
				return {
					height: el.getBoundingClientRect().height,
					fontSize: getComputedStyle(el).fontSize,
					labelFontSize: getComputedStyle(label).fontSize,
					labelColor: getComputedStyle(label).color,
					countFontSize: getComputedStyle(count).fontSize,
					iconWidth: el.querySelector("svg")?.getBoundingClientRect().width,
					barHeight: bar.getBoundingClientRect().height,
					barWidth: bar.getBoundingClientRect().width,
					barFill: bar.firstElementChild?.getBoundingClientRect().width,
					labelWidth: label.getBoundingClientRect().width,
					ellipsis: getComputedStyle(label).textOverflow,
					countVisible: label.getBoundingClientRect().right <= count.getBoundingClientRect().left,
					contained: bar.getBoundingClientRect().right <= el.getBoundingClientRect().right,
				};
			});
			expect(metrics).toMatchObject({ height: 17, fontSize: "12px", labelFontSize: "10px", labelColor: "rgb(197, 203, 211)", countFontSize: "12px", iconWidth: 12, barHeight: 10, ellipsis: "ellipsis", countVisible: true, contained: true });
			expect(metrics.labelWidth).toBeGreaterThan(50);
			expect(metrics.barFill).toBeCloseTo(metrics.barWidth / 2, 1);
			expect(await page.getByRole("button", { name: `${label} 125/250` }).count()).toBe(1);
		}
	} finally {
		await browser.close();
	}
});
