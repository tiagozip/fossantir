import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("Gaia search modes distinguish pressed buttons in forced colors", async () => {
	const css = await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/gaia-query.css"].map((file) => Bun.file(join(root, file)).text()));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const button = (label: string, pressed: boolean) => `<button class="bp6-button bp6-minimal${pressed ? " bp6-active" : ""}" aria-pressed="${pressed}"><span class="bp6-icon"><svg width="16" height="16"></svg></span><span class="bp6-button-text">${label}</span></button>`;
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css.join("\n")}</style></head><body class="bp6-dark"><div class="gx-geo-search"><div class="gx-geo-search-modes gx-geo-search-areas">${button("View", true)}${button("All", false)}</div><div class="gx-geo-search-modes">${button("Static range", true)}${button("Rolling window", false)}</div><div class="gx-geo-search-dates"><div class="bp6-input-group"><input class="bp6-input" type="date" aria-label="Start date"></div></div><div class="bp6-html-select"><select aria-label="Search object type"><option>Airports</option></select></div><div class="bp6-input-group"><input class="bp6-input" aria-label="Search title"></div></div></body></html>`);
		const paint = (label: string) => page.getByRole("button", { name: label, exact: true }).evaluate((button) => {
			const style = getComputedStyle(button);
			return [style.backgroundColor, style.color];
		});
		const normal = await paint("View");
		await page.emulateMedia({ forcedColors: "active" });
		expect(await paint("View")).not.toEqual(await paint("All"));
		expect(await paint("Static range")).not.toEqual(await paint("Rolling window"));
		expect(await page.getByRole("button", { name: "View", exact: true }).locator(".bp6-icon").evaluate((icon) => getComputedStyle(icon).color)).not.toBe(await page.getByRole("button", { name: "All", exact: true }).locator(".bp6-icon").evaluate((icon) => getComputedStyle(icon).color));
		const field = (name: string) => page.locator(`:is(input, select)[aria-label="${name}"]`);
		const edge = (name: string) => field(name).evaluate((input) => {
			const style = getComputedStyle(input);
			return [style.outlineStyle, style.outlineWidth, style.outlineColor];
		});
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			await field("Search title").focus();
			const idle = await edge("Start date");
			expect(idle.slice(0, 2)).toEqual(["solid", "1px"]);
			await field("Start date").focus();
			const focused = await edge("Start date");
			expect(focused.slice(0, 2)).toEqual(["solid", "2px"]);
			expect(focused[2]).not.toBe(idle[2]);
			expect((await edge("Search title")).slice(0, 2)).toEqual(["solid", "1px"]);
			const selectIdle = await edge("Search object type");
			expect(selectIdle.slice(0, 2)).toEqual(["solid", "1px"]);
			await field("Search object type").focus();
			const selectFocused = await edge("Search object type");
			expect(selectFocused.slice(0, 2)).toEqual(["solid", "2px"]);
			expect(selectFocused[2]).not.toBe(selectIdle[2]);
			await field("Search object type").blur();
		}
		await page.emulateMedia({ forcedColors: "none", colorScheme: "light" });
		expect(await paint("View")).toEqual(normal);
		expect((await edge("Search title"))[0]).toBe("none");
		expect((await edge("Search object type"))[0]).toBe("none");
	} finally {
		await browser.close();
	}
});
