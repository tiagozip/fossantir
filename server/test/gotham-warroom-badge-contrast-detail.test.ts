import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { badgeInk } from "../../web/gotham/warroom-badge";

const root = new URL("../../", import.meta.url);
const gotham = await Bun.file(new URL("web/gotham/gotham.css", root)).text();
const styles = await Bun.file(new URL("web/gotham/warroom.css", root)).text();
const colors = ["#4C90F0", "#C87619", "#32A467", "#E76A6E", "#BDADFF", "#D1980B", "#68C1EE", "#72CA9B", "#8F99A8"];

const luminosity = (color: string) => {
	const channels = (color.match(/[\da-f]{2}/gi) ?? []).slice(0, 3).map((channel) => Number.parseInt(channel, 16) / 255).map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
	return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
};

test("War Room object badge icons remain distinguishable from ontology colors", async () => {
	const browser = await chromium.launch();
	try {
		for (const forcedColors of ["none", "active"] as const) {
			const page = await browser.newPage({ viewport: { width: 700, height: 400 }, forcedColors, colorScheme: "dark" });
			await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wr">${colors.map((color) => `<span class="gx-wr-square" style="background:${color};color:${badgeInk(color)}"><svg class="gx-icon" width="14" height="14"><path d="M0 0h14v14H0z"/></svg></span>`).join("")}</div></body></html>`);
			await page.addStyleTag({ content: `${gotham}\n${styles}` });
			const contrasts = await page.locator(".gx-wr-square").evaluateAll((elements) => elements.map((element) => {
				const icon = element.querySelector("svg") as SVGElement;
				return { background: getComputedStyle(element).backgroundColor, glyph: getComputedStyle(icon).fill };
			}));
			for (const pair of contrasts) {
				const hex = (value: string) => `#${(value.match(/\d+/g) ?? []).slice(0, 3).map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`;
				const a = luminosity(hex(pair.background));
				const b = luminosity(hex(pair.glyph));
				const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
				expect(ratio).toBeGreaterThanOrEqual(3);
			}
			await page.close();
		}
	} finally {
		await browser.close();
	}
});
