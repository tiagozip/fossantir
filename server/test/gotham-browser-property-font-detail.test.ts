import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("uses horizontal profile property rows with wrapping values and narrow containment", async () => {
	const css = (await Promise.all([
		"../../node_modules/@blueprintjs/core/lib/css/blueprint.css",
		"../../web/gotham/gotham.css",
		"../../web/gotham/browser.css",
		"../../web/gotham/browser-profile.css",
	].map((path) => Bun.file(new URL(path, import.meta.url)).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		const rows = Array.from({ length: 6 }, (_, i) => `<div class="gx-br-propitem"><dt title="Field ${i + 1}">Field ${i + 1}</dt><dd title="Value ${i + 1}">Value ${i + 1}</dd></div>`).join("");
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><main class="gx-br"><section class="gx-br-card gx-br-profile-props" style="width:382px"><div class="gx-br-card-head"><span class="gx-br-card-title">Properties</span></div><dl class="gx-br-propgrid">${rows}</dl></section></main></body></html>`);
		const measure = () => page.locator(".gx-br-propgrid").evaluate((grid) => {
			const items = [...grid.querySelectorAll(".gx-br-propitem")];
			const label = items[0]?.querySelector("dt");
			const value = items[0]?.querySelector("dd");
			if (!label || !value) throw new Error("Missing property text");
			return {
				oneRowPerProperty: items.every((el, i) => i === 0 || el.getBoundingClientRect().top > items[i - 1].getBoundingClientRect().top),
				aligned: label.getBoundingClientRect().top === value.getBoundingClientRect().top,
				separated: label.getBoundingClientRect().right <= value.getBoundingClientRect().left,
				labelFont: getComputedStyle(label).fontSize,
				valueFont: getComputedStyle(value).fontSize,
				overflow: grid.scrollWidth > grid.clientWidth,
			};
		});
		const expected = { oneRowPerProperty: true, aligned: true, separated: true, labelFont: "10px", valueFont: "10px", overflow: false };
		expect(await measure()).toEqual(expected);
		const nativeGeometry = await page.locator(".gx-br-propgrid").evaluate((grid) => {
			const items = [...grid.querySelectorAll<HTMLElement>(".gx-br-propitem")];
			const first = items[0];
			const last = items.at(-1);
			const card = grid.closest(".gx-br-card");
			const label = first?.querySelector("dt");
			const value = first?.querySelector("dd");
			if (!first || !last || !card || !label || !value) throw new Error("Missing property row");
			return {
				leftInset: Math.round(first.getBoundingClientRect().left - card.getBoundingClientRect().left),
				labelWidth: Math.round(label.getBoundingClientRect().width),
				valueGap: Math.round(value.getBoundingClientRect().left - label.getBoundingClientRect().right),
				dividers: items.slice(0, -1).filter((item) => getComputedStyle(item).borderBottomWidth === "1px").length,
				lastDivider: getComputedStyle(last).borderBottomWidth,
			};
		});
		expect(nativeGeometry).toEqual({ leftInset: 6, labelWidth: 128, valueGap: 0, dividers: 5, lastDivider: "0px" });
		await page.locator(".gx-br-card").evaluate((card) => { (card as HTMLElement).style.width = "195px"; });
		expect(await measure()).toEqual(expected);
		await page.locator(".gx-br-propitem").first().evaluate((item) => {
			const long = "Unbroken".repeat(20);
			const label = item.querySelector("dt");
			const value = item.querySelector("dd");
			if (!label || !value) throw new Error("Missing property text");
			label.textContent = long;
			label.title = long;
			value.textContent = long;
			value.title = long;
		});
		expect(await measure()).toEqual(expected);
		const text = await page.locator(".gx-br-propitem").first().evaluate((item) => {
			const label = item.querySelector("dt");
			const value = item.querySelector("dd");
			if (!label || !value) throw new Error("Missing property text");
			return {
				labelClipped: label.scrollWidth > label.clientWidth && getComputedStyle(label).textOverflow === "ellipsis" && label.title === label.textContent,
				valueWraps: value.getBoundingClientRect().height > 14 && value.scrollWidth <= value.clientWidth && value.title === value.textContent,
			};
		});
		expect(text).toEqual({ labelClipped: true, valueWraps: true });
		await page.emulateMedia({ forcedColors: "active" });
		expect(await measure()).toEqual(expected);
	} finally {
		await browser.close();
	}
});
