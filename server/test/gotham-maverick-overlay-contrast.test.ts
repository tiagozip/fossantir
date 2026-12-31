import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("selected detection caption and number remain readable across system palettes", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ colorScheme: "dark" });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><button class="bp6-button bp6-minimal gx-mv-box gx-mv-box-active" style="position:relative;width:100px;height:100px;color:#4c90f0"><span class="gx-mv-box-tag" style="background:#4c90f0">1</span><span class="gx-mv-box-label">Building 67%</span></button></body></html>');
		await page.addStyleTag({ content: css });
		const elements = page.locator(".gx-mv-box-tag, .gx-mv-box-label");
		for (const media of [
			{ forcedColors: "none" as const, colorScheme: "dark" as const },
			{ forcedColors: "active" as const, colorScheme: "light" as const },
			{ forcedColors: "active" as const, colorScheme: "dark" as const },
		]) {
			await page.emulateMedia(media);
			const ratios = await elements.evaluateAll((nodes) => nodes.map((node) => {
				const style = getComputedStyle(node);
				const parse = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
				const foreground = parse(style.color);
				const background = parse(style.backgroundColor);
				const alpha = background[3] ?? 1;
				const luminance = (channels: number[]) => {
					const [r, g, b] = channels.slice(0, 3).map((channel) => channel / 255).map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
					return 0.2126 * r + 0.7152 * g + 0.0722 * b;
				};
				return [0, 255].map((tile) => {
					const fill = background.slice(0, 3).map((channel) => channel * alpha + tile * (1 - alpha));
					const text = luminance(foreground);
					const surface = luminance(fill);
					return (Math.max(text, surface) + 0.05) / (Math.min(text, surface) + 0.05);
				});
			}));
			for (const pair of ratios) for (const ratio of pair) expect(ratio).toBeGreaterThanOrEqual(4.5);
		}
	} finally {
		await browser.close();
	}
});
