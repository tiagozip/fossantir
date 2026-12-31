import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("selected channel retains its Highlight edge and keyboard focus in forced colors", async () => {
	const paths = ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/chat.css"];
	const css = (await Promise.all(paths.map((path) => Bun.file(path).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ forcedColors: "active" });
		await page.setContent(`<html class="bp6-dark"><style>${css}</style><body class="bp6-dark"><div class="gx-ch-europa"><button class="bp6-button bp6-minimal gx-plain gx-ch-row gx-active" aria-current="page">Selected</button><button class="bp6-button bp6-minimal gx-plain gx-ch-row">Idle</button></div><span id="highlight" style="color:Highlight"></span></body></html>`);
		const selected = page.getByRole("button", { name: "Selected", exact: true });
		const idle = page.getByRole("button", { name: "Idle", exact: true });
		const edge = (element: Element) => {
			const style = getComputedStyle(element);
			return { width: style.borderLeftWidth, color: style.borderLeftColor };
		};
		await page.keyboard.press("Tab");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const highlight = await page.locator("#highlight").evaluate((element) => getComputedStyle(element).color);
			expect(await selected.evaluate(edge)).toEqual({ width: "3px", color: highlight });
			expect((await idle.evaluate(edge)).width).toBe("0px");
			expect(await selected.evaluate((element) => ({ keyboard: element.matches(":focus-visible"), outline: getComputedStyle(element).outlineStyle }))).toEqual({ keyboard: true, outline: "solid" });
		}
	} finally {
		await browser.close();
	}
}, 60_000);
