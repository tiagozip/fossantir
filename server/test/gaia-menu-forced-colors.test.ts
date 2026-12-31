import { expect, test } from "bun:test";
import { chromium } from "playwright";

const portals = ["board-actions", "board-sort", "selection-actions", "legend", "bookmarks", "floating-basemap", "basemap-bar", "drawing-tools"];

test("Gaia menu borders survive light and dark forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const blueprint = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();
		const gotham = await Bun.file("web/gotham/gotham.css").text();
		const bundle = await Bun.build({ entrypoints: ["web/gotham/gaia-menu-dismissal.ts"], target: "browser" });
		const stylesheet = bundle.outputs.find(output => output.path.endsWith(".css"));
		if (!stylesheet) throw new Error("Missing Gaia menu stylesheet");
		const menuStyles = await stylesheet.text();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}\n${gotham}\n${menuStyles}</style></head><body class="bp6-dark">${[...portals.map(name => `gx-gaia-${name}-portal`), "unrelated-portal"].map(name => `<div class="bp6-portal ${name}"><div class="bp6-popover bp6-minimal"><div class="bp6-popover-content">Menu</div></div></div>`).join("")}</body></html>`);
		const popovers = page.locator(".bp6-popover");
		const outlines = () => popovers.evaluateAll(elements => elements.map((element) => {
			const style = getComputedStyle(element);
			return { width: style.outlineWidth, style: style.outlineStyle, color: style.outlineColor, background: style.backgroundColor };
		}));
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const states = await outlines();
			for (const state of states.slice(0, portals.length)) {
				expect(state.width).toBe("1px");
				expect(state.style).toBe("solid");
				expect(state.color).not.toBe(state.background);
			}
			expect(states.at(-1)?.style).toBe("none");
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect((await outlines()).every(state => state.style === "none")).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);
