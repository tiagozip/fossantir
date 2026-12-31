import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("filled controls, disabled borders, pills, badges and review status stay distinct in forced colors", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent(
			'<html class="bp6-dark"><body class="bp6-dark"><div class="gx-mv"><aside class="gx-mv-panel"><header class="gx-mv-panel-head"><button id="send-on" type="button" class="bp6-button bp6-small bp6-intent-primary">Send to Gaia</button><button id="send-off" type="button" class="bp6-button bp6-small bp6-intent-primary" disabled>Send to Gaia</button></header><div class="gx-mv-context">Reviewing <span class="gx-mv-context-pill"><span>Coastal station</span></span></div><div class="gx-mv-cards"><div class="gx-mv-card gx-on"><button type="button" class="bp6-button bp6-minimal gx-mv-card-head"><span class="gx-mv-badge" style="background:#4C90F0">1</span></button><div class="gx-mv-card-body"><div class="gx-mv-qc gx-mv-qc-pending"><span>Review status</span><strong>Unreviewed</strong></div></div></div><div class="bp6-non-ideal-state"><button id="clear-btn" type="button" class="bp6-button">Clear detection filters</button></div></div></aside><div class="gx-mv-stage"><div class="bp6-non-ideal-state"><button id="show-btn" type="button" class="bp6-button">Show all images</button></div><div class="gx-mv-transport"><button id="tr-on" type="button" class="bp6-button bp6-small bp6-intent-success">Confirm</button><button id="tr-confirm-off" type="button" class="bp6-button bp6-small bp6-intent-success" disabled>Confirm</button><button id="tr-dismiss-off" type="button" class="bp6-button bp6-small" disabled>Dismiss</button></div></div></div><div class="gx-mv-loading"><div class="bp6-non-ideal-state"><button id="retry-on" type="button" class="bp6-button">Retry</button><button id="retry-off" type="button" class="bp6-button bp6-disabled" aria-disabled="true" aria-busy="true">Retry</button></div></div></body></html>',
		);
		await page.addStyleTag({ content: css });
		const read = () =>
			page.evaluate(() => {
				const readButton = (selector: string) => {
					const el = document.querySelector(selector) as Element;
					const st = getComputedStyle(el);
					return { width: st.borderTopWidth, style: st.borderTopStyle, border: st.borderTopColor, color: st.color, bg: st.backgroundColor };
				};
				const readSurface = (selector: string) => {
					const el = document.querySelector(selector) as Element;
					const st = getComputedStyle(el);
					const box = el.getBoundingClientRect();
					return { outlineWidth: st.outlineWidth, outlineStyle: st.outlineStyle, outlineOffset: st.outlineOffset, outlineColor: st.outlineColor, bg: st.backgroundColor, w: box.width, h: box.height };
				};
				return {
					enabled: ["#send-on", "#clear-btn", "#show-btn", "#retry-on", "#tr-on"].map(readButton),
					disabled: ["#send-off", "#tr-confirm-off", "#tr-dismiss-off", "#retry-off"].map(readButton),
					surfaces: [".gx-mv-context-pill", ".gx-mv-badge", ".gx-mv-qc"].map(readSurface),
				};
			});
		const baseline = await read();
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const state = await read();
			const enabledBorder = state.enabled[0].border;
			for (const button of state.enabled) {
				expect({ colorScheme, width: button.width, style: button.style }).toEqual({ colorScheme, width: "1px", style: "solid" });
				expect(button.border).not.toBe(button.bg);
			}
			for (const button of state.disabled) {
				expect({ colorScheme, width: button.width, style: button.style }).toEqual({ colorScheme, width: "1px", style: "solid" });
				expect(button.border).toBe(button.color);
				expect(button.border).not.toBe(enabledBorder);
			}
			for (const [index, surface] of state.surfaces.entries()) {
				expect({ colorScheme, width: surface.outlineWidth, style: surface.outlineStyle, offset: surface.outlineOffset }).toEqual({ colorScheme, width: "1px", style: "solid", offset: "-1px" });
				expect(surface.outlineColor).not.toBe(surface.bg);
				expect(surface.w).toBe(baseline.surfaces[index].w);
				expect(surface.h).toBe(baseline.surfaces[index].h);
			}
		}
		await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });
		const restored = await read();
		for (const button of [...restored.enabled, ...restored.disabled]) expect(button.width).toBe("0px");
		for (const surface of restored.surfaces) expect(surface.outlineStyle).not.toBe("solid");
	} finally {
		await browser.close();
	}
}, 240000);
