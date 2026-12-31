import { beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

let js = "";
let css = "";

beforeAll(async () => {
	const scratch = mkdtempSync(join(tmpdir(), "gaia-detail-fc-"));
	try {
		symlinkSync(join(root, "node_modules"), join(scratch, "node_modules"));
		await Bun.write(join(scratch, "preview.tsx"), `import { FocusStyleManager } from "@blueprintjs/core";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BoardPanel, type Facets, FilterPanel } from ${JSON.stringify(join(root, "web/gotham/gaia-panels.tsx"))};
FocusStyleManager.onlyShowFocusOnTabs();
const airportType = { apiName: "airports", displayName: "Airport", primaryKey: "code", properties: {} };
const flightType = { apiName: "flights", displayName: "Flight", primaryKey: "id", properties: {} };
const items = [
	{ o: { __apiName: "airports", __primaryKey: "AMS", code: "AMS" }, type: airportType },
	{ o: { __apiName: "airports", __primaryKey: "OSL", code: "OSL" }, type: airportType },
	{ o: { __apiName: "flights", __primaryKey: "F1", id: "F1" }, type: flightType },
];
const App = () => {
	const [facets, setFacets] = useState<Facets>({});
	const [days, setDays] = useState<[string, string]>();
	return (
		<div className="gx-gaia">
			<div className="gx-gaia-body">
				<aside className="gx-left">
					<div className="gx-tree">
						<button type="button" className="bp6-button bp6-minimal gx-tree-row gx-current">Selected airport</button>
					</div>
				</aside>
				<div className="gx-legend">
					<button type="button" className="bp6-button bp6-minimal gx-legend-row"><span className="gx-legend-swatch" style={{ background: "rgb(76, 144, 240)" }} />Airports</button>
				</div>
				<FilterPanel items={items} facets={facets} onFacets={setFacets} days={days} onDays={setDays} onClose={() => {}} />
				<BoardPanel onPick={() => {}} />
			</div>
		</div>
	);
};
const container = document.getElementById("root");
if (container) createRoot(container).render(<App />);`);
		const build = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const script = build.outputs.find((output) => output.path.endsWith(".js"));
		if (!script) throw new Error("Missing preview bundle");
		js = await script.text();
		css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/gaia-query.css"].map((path) => Bun.file(join(root, path)).text()))).join("\n");
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);

test("Gaia mounted FilterPanel and BoardPanel preserve forced-colors selection under real pointer clicks", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.route("**/*", (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== "http://localhost") return route.abort();
			if (url.pathname === "/preview") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/preview.css"></head><body class="bp6-dark"><div id="root"></div><script src="/preview.js"></script></body></html>' });
			if (url.pathname === "/preview.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (url.pathname === "/preview.css") return route.fulfill({ contentType: "text/css", body: css });
			if (url.pathname === "/gotham/api/v1/boards") return route.fulfill({ json: { data: [{ name: "Ops board", cards: [{ id: "1", type: "airports", pk: "AMS", title: "Check runway", stage: "triage", priority: 1, checks: [false], assignee: "u1", created: "2026-01-01", log: [] }, { id: "2", type: "airports", pk: "OSL", title: "Clear gate", stage: "done", priority: 2, checks: [true], assignee: "u1", created: "2026-01-01", log: [] }] }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/preview");
		await page.locator(".gx-bp-card").first().waitFor();

		const normalFill = await page.locator(".gx-fp-track span").first().evaluate((el) => getComputedStyle(el).backgroundColor);
		await page.emulateMedia({ forcedColors: "active" });

		const sig = (locator: ReturnType<typeof page.locator>) => locator.evaluate((el) => {
			const s = getComputedStyle(el);
			return `${s.backgroundColor}|${s.color}|${s.outlineStyle}:${s.outlineWidth}:${s.outlineColor}|${s.borderTopWidth}:${s.borderTopColor}|${s.borderLeftWidth}:${s.borderLeftColor}`;
		});

		const staticCues = await page.evaluate(() => {
			const style = (sel: string, pseudo?: string) => {
				const el = document.querySelector(sel);
				if (!el) throw new Error(`Missing ${sel}`);
				return getComputedStyle(el, pseudo);
			};
			return {
				leftBg: style(".gx-left").backgroundColor,
				treeBar: style(".gx-tree-row.gx-current", "::before").backgroundColor,
				fpBg: style(".gx-fp").backgroundColor,
				fpBar: style(".gx-fp-track span").backgroundColor,
				fpTrackBorder: style(".gx-fp-track").borderTopWidth,
				swatch: style(".gx-legend-swatch").backgroundColor,
				diamond: style(".gx-bp-diamond").backgroundColor,
			};
		});
		expect(staticCues.treeBar).not.toBe(staticCues.leftBg);
		expect(staticCues.fpBar).not.toBe(staticCues.fpBg);
		expect(staticCues.fpTrackBorder).not.toBe("0px");
		expect(staticCues.swatch).toBe("rgb(76, 144, 240)");
		expect(staticCues.diamond).toBe("rgb(171, 179, 191)");

		const facetRow = page.locator(".gx-fp-row").first();
		const facetIdle = await sig(facetRow);
		await facetRow.click();
		expect(await page.evaluate(() => document.documentElement.classList.contains("bp6-focus-disabled"))).toBe(true);
		expect(await facetRow.getAttribute("aria-pressed")).toBe("true");
		expect(await sig(facetRow)).not.toBe(facetIdle);
		const dimmedFacet = page.locator(".gx-fp-row.gx-dim");
		expect(await dimmedFacet.isEnabled()).toBe(true);
		expect(await dimmedFacet.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");

		const openOnly = page.getByRole("button", { name: "Only cards with open steps", exact: true });
		const openIdle = await sig(openOnly);
		await openOnly.click();
		expect(await openOnly.getAttribute("aria-pressed")).toBe("true");
		expect(await sig(openOnly)).not.toBe(openIdle);
		await openOnly.click();

		const triageChip = page.locator(".gx-bp-chips").getByRole("button", { name: "Triage", exact: true });
		const stageBtn = page.locator(".gx-bp-stage");
		const stageAll = await sig(stageBtn);
		const chipIdle = await sig(triageChip);
		await triageChip.click();
		expect(await triageChip.getAttribute("aria-pressed")).toBe("true");
		expect(await stageBtn.getAttribute("aria-pressed")).toBe("false");
		expect(await sig(triageChip)).not.toBe(chipIdle);
		expect(await sig(stageBtn)).not.toBe(stageAll);
		const idleChip = page.locator(".gx-bp-chips").getByRole("button", { name: "Done", exact: true });
		expect(await idleChip.isEnabled()).toBe(true);
		expect(await idleChip.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");

		const firstCard = page.locator(".gx-bp-card").first();
		const cardIdle = await sig(firstCard);
		await firstCard.click();
		expect(await firstCard.getAttribute("aria-pressed")).toBe("true");
		expect(await sig(firstCard)).not.toBe(cardIdle);

		const pointerSelectedOutline = await facetRow.evaluate((el) => `${getComputedStyle(el).outlineStyle}:${getComputedStyle(el).outlineWidth}`);
		await page.locator(".gx-legend-row").focus();
		await page.keyboard.press("Tab");
		expect(await page.getByRole("button", { name: "Clear facet filters", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Tab");
		expect(await page.getByRole("button", { name: "Close filters", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		expect(await facetRow.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await page.evaluate(() => document.documentElement.classList.contains("bp6-focus-disabled"))).toBe(false);
		expect(await facetRow.evaluate((el) => `${getComputedStyle(el).outlineStyle}:${getComputedStyle(el).outlineWidth}`)).not.toBe(pointerSelectedOutline);

		await page.emulateMedia({ forcedColors: "none" });
		expect(await dimmedFacet.evaluate((el) => getComputedStyle(el).opacity)).toBe("0.5");
		expect(await idleChip.evaluate((el) => getComputedStyle(el).opacity)).toBe("0.55");
		expect(await page.locator(".gx-fp-track span").first().evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(normalFill);
	} finally {
		await browser.close();
	}
});
