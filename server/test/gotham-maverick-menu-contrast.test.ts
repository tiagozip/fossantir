import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("review menu active and disabled items remain distinct and readable in forced colors", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ forcedColors: "active", colorScheme: "light" });
		await page.setContent(
			'<html class="bp6-dark"><body class="bp6-dark"><div class="bp6-portal gx-mv-menu"><div class="bp6-popover"><div class="bp6-popover-content"><ul class="bp6-menu" role="menu"><li><a id="active" class="bp6-menu-item bp6-active" role="menuitem" tabindex="0"><span class="bp6-icon bp6-menu-item-icon"></span><div class="bp6-text-overflow-ellipsis bp6-fill">Building</div><span class="bp6-menu-item-label">2</span></a></li><li><a id="normal" class="bp6-menu-item" role="menuitem" tabindex="0"><span class="bp6-icon bp6-menu-item-icon"></span><div class="bp6-text-overflow-ellipsis bp6-fill">Vehicle</div><span class="bp6-menu-item-label">1</span></a></li><li><a id="disabled" class="bp6-menu-item bp6-disabled" role="menuitem" aria-disabled="true" tabindex="-1"><span class="bp6-icon bp6-menu-item-icon"></span><div class="bp6-text-overflow-ellipsis bp6-fill">Confirm all shown</div></a></li></ul></div></div></div></body></html>',
		);
		await page.addStyleTag({ content: css });
		const read = () =>
			page.evaluate(() => {
				const parse = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
				const lum = (rgb: number[]) => {
					const [r, g, b] = rgb.slice(0, 3).map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
					return 0.2126 * r + 0.7152 * g + 0.0722 * b;
				};
				const composite = (fg: number[], bg: number[]) => {
					const a = fg[3] ?? 1;
					return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a));
				};
				const ratio = (fgColor: string, bgColor: string, baseBg: string) => {
					const surface = composite(parse(bgColor), parse(baseBg));
					const text = composite(parse(fgColor), surface);
					const a = lum(text);
					const b = lum(surface);
					return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
				};
				const menu = document.querySelector(".bp6-menu") as Element;
				const active = document.querySelector("#active") as Element;
				const normal = document.querySelector("#normal") as Element;
				const disabled = document.querySelector("#disabled") as Element;
				const menuBg = getComputedStyle(menu).backgroundColor;
				const activeStyle = getComputedStyle(active);
				const activeLabel = getComputedStyle(active.querySelector(".bp6-menu-item-label") as Element);
				const activeIcon = getComputedStyle(active.querySelector(".bp6-menu-item-icon") as Element);
				const normalStyle = getComputedStyle(normal);
				const normalIcon = getComputedStyle(normal.querySelector(".bp6-menu-item-icon") as Element);
				const disabledStyle = getComputedStyle(disabled);
				const disabledIcon = getComputedStyle(disabled.querySelector(".bp6-menu-item-icon") as Element);
				const activeSurface = composite(parse(activeStyle.backgroundColor), parse(menuBg));
				const normalSurface = composite(parse(normalStyle.backgroundColor), parse(menuBg));
				return {
					menuBg,
					activeBg: activeStyle.backgroundColor,
					activeColor: activeStyle.color,
					activeSurface,
					normalSurface,
					activeContrast: ratio(activeStyle.color, activeStyle.backgroundColor, menuBg),
					activeLabelContrast: ratio(activeLabel.color, activeStyle.backgroundColor, menuBg),
					activeIconContrast: ratio(activeIcon.color, activeStyle.backgroundColor, menuBg),
					normalBg: normalStyle.backgroundColor,
					normalColor: normalStyle.color,
					normalIconColor: normalIcon.color,
					disabledColor: disabledStyle.color,
					disabledIconColor: disabledIcon.color,
				};
			});
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const state = await read();
			expect({ colorScheme, surface: state.activeSurface }).not.toEqual({ colorScheme, surface: state.normalSurface });
			expect(state.activeContrast).toBeGreaterThanOrEqual(4.5);
			expect(state.activeLabelContrast).toBeGreaterThanOrEqual(4.5);
			expect(state.activeIconContrast).toBeGreaterThanOrEqual(4.5);
			expect({ colorScheme, color: state.disabledColor }).not.toEqual({ colorScheme, color: state.normalColor });
			expect({ colorScheme, icon: state.disabledIconColor }).not.toEqual({ colorScheme, icon: state.normalIconColor });
		}
		await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });
		const normal = await read();
		expect(normal.activeBg).toBe("rgba(45, 114, 210, 0.2)");
		expect(normal.activeColor).toBe("rgb(138, 187, 255)");
		expect(normal.disabledColor).toBe("rgba(171, 179, 191, 0.6)");
	} finally {
		await browser.close();
	}
}, 240000);
