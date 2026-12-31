import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";

test("Gaia Home frame preserves artifact browser layout and narrow tab access", async () => {
	const { chromium } = await import(playwrightPath);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1662, height: 1080 } });
		const css = await Bun.file(join(root, "web/gotham/gotham.css")).text();
		const home = await Bun.file(join(root, "web/gotham/gaia-home.css")).text();
		const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>*{box-sizing:border-box}body{margin:0}</style><style>${blueprint}\n${css}\n${home}</style><header class="gx-bar"></header><main style="height:calc(100dvh - 32px)"><div class="gx-gh"><header class="gx-gh-head"><h1>Gaia home</h1><button>New map</button></header><section class="gx-gh-feature"><div class="gx-gh-preview">Map preview not available</div><div class="gx-gh-summary">Summary</div></section><nav class="gx-gh-tabs"><button class="bp6-button bp6-minimal">All artifacts</button><button class="bp6-button bp6-minimal" aria-pressed="false">Maps</button><button class="bp6-button bp6-minimal" aria-pressed="false">Sheets</button><button class="bp6-button bp6-minimal gx-active" aria-pressed="true">Slide decks</button><button class="bp6-button bp6-minimal">Videos</button><div class="bp6-input-group"><input class="bp6-input" aria-label="Search artifacts" /></div></nav><div class="gx-gh-content"><aside class="gx-gh-filters"><button class="bp6-button bp6-minimal gx-active" aria-pressed="true">All artifacts</button><button class="bp6-button bp6-minimal" aria-pressed="false">Created by me</button></aside><div class="gx-gh-table"><div class="gx-gh-row gx-gh-columns"><span>Name</span><span>Type</span><span>Created by</span><span>Last updated</span><span>Actions</span></div><button class="gx-gh-row"><span class="gx-gh-name">Example artifact</span><span>Slide deck</span><span>Other</span><span>1/1/2026</span><span>...</span></button></div></div></div></main></body></html>`);
		expect(await page.locator(".gx-gh").boundingBox()).toMatchObject({ x: 0, y: 32, width: 1662, height: 1048 });
		expect(await page.locator(".gx-gh-tabs").boundingBox()).toMatchObject({ y: 565, height: 50 });
		expect(await page.locator(".gx-gh-tabs").evaluate((element: HTMLElement) => getComputedStyle(element).borderBottomColor)).toBe("rgb(18, 19, 24)");
		expect(await page.locator(".gx-gh-table").evaluate((element: HTMLElement) => getComputedStyle(element).backgroundColor)).toBe("rgb(36, 40, 48)");
		expect(await page.getByRole("button", { name: "Slide decks" }).boundingBox()).toMatchObject({ y: 565, height: 49 });
		expect(await page.getByRole("button", { name: "Slide decks" }).evaluate((element: HTMLElement) => getComputedStyle(element).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
		expect(await page.locator(".gx-gh-columns").boundingBox()).toMatchObject({ x: 274, y: 615, height: 36 });
		expect(await page.locator(".gx-gh-filters").boundingBox()).toMatchObject({ x: 0, y: 615, width: 274 });
		expect(await page.locator(".gx-gh-filters").evaluate((element: HTMLElement) => ({ background: getComputedStyle(element).backgroundColor, border: getComputedStyle(element).borderRightColor }))).toEqual({ background: "rgb(36, 40, 48)", border: "rgb(18, 19, 24)" });
		expect((await page.locator(".gx-gh-row").nth(1).boundingBox())?.height).toBe(38);
		const artifactRow = page.getByRole("button", { name: /Example artifact/ });
		await artifactRow.focus();
		expect(await artifactRow.evaluate((element: HTMLElement) => Number.parseFloat(getComputedStyle(element).outlineOffset))).toBeLessThan(0);
		await page.setViewportSize({ width: 320, height: 480 });
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
		expect((await page.locator(".gx-gh-filters").boundingBox())?.width).toBe(116);
		await page.getByRole("button", { name: "Created by me" }).click({ trial: true, timeout: 5000 });
		for (const name of ["All artifacts", "Maps", "Sheets", "Slide decks", "Videos"]) await page.locator(".gx-gh-tabs").getByRole("button", { name, exact: true }).click({ trial: true, timeout: 5000 });
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await page.evaluate(() => {
			const tab = document.querySelector(".gx-gh-tabs .bp6-button.gx-active");
			const filter = document.querySelector(".gx-gh-filters .bp6-button.gx-active");
			if (!tab || !filter) throw new Error("Missing active Home controls");
			return {
				tabBottom: getComputedStyle(tab).borderBottomWidth,
				filterLeft: getComputedStyle(filter).borderLeftWidth,
			};
		});
		expect(forced).toEqual({ tabBottom: "3px", filterLeft: "3px" });
		const searchInput = page.getByLabel("Search artifacts");
		expect(await searchInput.evaluate((element: HTMLElement) => getComputedStyle(element).outlineWidth)).toBe("1px");
		await searchInput.focus();
		expect(await searchInput.evaluate((element: HTMLElement) => getComputedStyle(element).outlineWidth)).toBe("2px");
		await page.emulateMedia({ forcedColors: "none" });
		for (const [width, height] of [[1280, 736], [1280, 735], [1280, 720], [1280, 615], [1280, 601], [1280, 600], [1280, 360], [320, 240]]) {
			await page.setViewportSize({ width, height });
			const tableBox = await page.locator(".gx-gh-table").boundingBox();
			expect(tableBox?.height).toBeGreaterThanOrEqual(120);
			await page.getByRole("button", { name: /Example artifact/ }).click({ trial: true, timeout: 5000 });
		}
	} finally {
		await browser.close();
	}
});
