import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("uses compact profile card headings without changing document card typography", async () => {
	const css = (await Promise.all([
		"../../node_modules/@blueprintjs/core/lib/css/blueprint.css",
		"../../web/gotham/gotham.css",
		"../../web/gotham/browser.css",
		"../../web/gotham/browser-states.css",
	].map((path) => Bun.file(new URL(path, import.meta.url)).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		const cards = ["profile-props", "profile-links", "profile-media", "doccard"].map((kind) => `<section class="gx-br-card gx-br-${kind}"><header class="gx-br-card-head"><svg class="gx-icon" width="16" height="16"><path fill="#8abbff" d="M0 0h16v16H0z" /></svg><span class="gx-br-card-title">${kind}</span><span class="gx-br-card-sum">8 objects</span></header></section>`).join("");
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><main class="gx-br">${cards}</main></body></html>`);
		const measure = () => page.locator(".gx-br-card-head").evaluateAll((elements) => elements.map((element) => {
			const title = element.querySelector(".gx-br-card-title");
			const summary = element.querySelector(".gx-br-card-sum");
			const icon = element.querySelector("svg");
			if (!title || !summary || !icon) throw new Error("Missing header content");
			return { height: element.getBoundingClientRect().height, gap: getComputedStyle(element).gap, left: getComputedStyle(element).paddingLeft, title: getComputedStyle(title).fontSize, summary: getComputedStyle(summary).fontSize, icon: icon.getBoundingClientRect().width };
		}));
		const initial = await measure();
		for (const header of initial.slice(0, 3)) expect(header).toEqual({ height: 28, gap: "4px", left: "8px", title: "11px", summary: "11px", icon: 12 });
		expect(initial[3]).toEqual({ height: 28, gap: "6px", left: "10px", title: "14px", summary: "13px", icon: 16 });
		await page.emulateMedia({ forcedColors: "active" });
		expect(await measure()).toEqual(initial);
		await page.setViewportSize({ width: 320, height: 615 });
		expect(await measure()).toEqual(initial);
	} finally {
		await browser.close();
	}
});
