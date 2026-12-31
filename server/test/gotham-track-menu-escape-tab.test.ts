import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const css = (path: string) => Bun.file(resolve(import.meta.dir, path)).text();

const scratch = mkdtempSync(join(tmpdir(), "track-menu-escape-tab-"));
const panelPath = resolve(import.meta.dir, "../../web/gotham/gaia-panels.tsx");
await Bun.write(
	join(scratch, "preview.tsx"),
	`import {createRoot} from "react-dom/client";import {TracksPanel} from ${JSON.stringify(panelPath)};const tracks=[{key:"fleet/1",id:"1",name:"Van 1",type:"Van",source:"Fleet",lon:5,lat:50,updatedAt:"2026-11-29T20:00:00Z",stale:false,properties:[]},{key:"fleet/2",id:"2",name:"Van 2",type:"Van",source:"Fleet",lon:5.1,lat:50.1,updatedAt:"2026-11-29T20:00:00Z",stale:false,properties:[]}];createRoot(document.getElementById("root")).render(<TracksPanel tracks={tracks} loading={false} onRetry={()=>{}} onClose={()=>{}} onLayers={()=>{}} onFollow={()=>{}} onCenter={()=>{}}/>);`,
);
symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
const built = await Bun.build({
	entrypoints: [join(scratch, "preview.tsx")],
	target: "browser",
	format: "iife",
	define: { "process.env.NODE_ENV": '"production"' },
});
const js = await built.outputs.find((o) => o.path.endsWith(".js"))?.text();
const styles = (
	await Promise.all(
		[
			"../../node_modules/@blueprintjs/core/lib/css/blueprint.css",
			"../../web/gotham/gotham.css",
			"../../web/gotham/gaia-track-card.css",
			"../../web/gotham/gaia-track-states.css",
		].map(css),
	)
).join("\n");
rmSync(scratch, { recursive: true, force: true });
if (!built.success || !js) throw new Error(built.logs.join("\n"));

test("escape then immediate tab or shift+tab leaves the closing more actions menu in card tab order", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
		await page.route("http://localhost/preview", (route) =>
			route.fulfill({
				contentType: "text/html",
				body: `<html class="bp6-dark"><head><meta charset="utf-8"><style>${styles}</style></head><body class="bp6-dark"><div id="root"></div><script src="/preview.js"></script></body></html>`,
			}),
		);
		await page.route("http://localhost/preview.js", (route) =>
			route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }),
		);
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.goto("http://localhost/preview");
		const more = page.getByRole("button", { name: "More actions for Van 1" });
		await more.waitFor();
		const activeInfo = () =>
			page.evaluate(() => {
				const el = document.activeElement as HTMLElement | null;
				const card = el?.closest(".gx-track-card")?.querySelector("h3")?.textContent?.trim() ?? "";
				return {
					insideMenu: !!el?.closest('[role="menu"], .bp6-popover'),
					label: el?.getAttribute("aria-label") ?? "",
					card,
				};
			});
		const menu = page.locator('.bp6-popover [role="menu"]').first();
		for (let round = 0; round < 2; round++) {
			await more.click();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.press("Escape");
			await page.keyboard.press("Shift+Tab");
			expect(await activeInfo()).toEqual({ insideMenu: false, label: "Assign task", card: "Van 1" });
			await menu.waitFor({ state: "detached" });
			expect(await activeInfo()).toEqual({ insideMenu: false, label: "Assign task", card: "Van 1" });

			await more.click();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			expect(await activeInfo()).toEqual({ insideMenu: false, label: "Follow on map", card: "Van 2" });
			await menu.waitFor({ state: "detached" });
			expect(await activeInfo()).toEqual({ insideMenu: false, label: "Follow on map", card: "Van 2" });
		}
		await more.click();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
		await page.keyboard.press("Shift+Tab");
		expect(await activeInfo()).toEqual({ insideMenu: false, label: "Assign task", card: "Van 1" });
		await menu.waitFor({ state: "detached" });
		expect(await more.getAttribute("aria-expanded")).toBe("false");

		await more.click();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
		await page.keyboard.press("Tab");
		expect(await activeInfo()).toEqual({ insideMenu: false, label: "Follow on map", card: "Van 2" });
		await menu.waitFor({ state: "detached" });
		expect(await more.getAttribute("aria-expanded")).toBe("false");

		await more.click();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
		await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")));
		await menu.waitFor({ state: "detached" });
		expect(await more.getAttribute("aria-expanded")).toBe("false");
	} finally {
		await browser.close();
	}
}, 240_000);
