import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const css = (path: string) => Bun.file(resolve(import.meta.dir, path)).text();

const scratch = mkdtempSync(join(tmpdir(), "track-forced-colors-"));
const panelPath = resolve(import.meta.dir, "../../web/gotham/gaia-panels.tsx");
await Bun.write(
	join(scratch, "preview.tsx"),
	`import {createRoot} from "react-dom/client";import {TracksPanel} from ${JSON.stringify(panelPath)};const tracks=[{key:"fleet/1",id:"1",name:"Van 1",type:"Van",source:"Fleet",lon:5,lat:50,updatedAt:"2026-11-29T20:00:00Z",stale:false,properties:[]},{key:"fleet/2",id:"2",name:"Van 2",type:"Van",source:"Fleet",lon:5.1,lat:50.1,updatedAt:"2026-11-29T20:00:00Z",stale:false,properties:[]}];createRoot(document.getElementById("root")).render(<TracksPanel tracks={tracks} followKey="fleet/1" selectedKey="fleet/1" loading={false} onRetry={()=>{}} onClose={()=>{}} onLayers={()=>{}} onFollow={()=>{}} onCenter={()=>{}}/>);`,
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

test("selected cards and active track buttons remain distinguishable under forced-colors", async () => {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ forcedColors: "active", viewport: { width: 900, height: 700 } });
		const page = await context.newPage();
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
		await page.getByRole("button", { name: "Stop following" }).waitFor();
		const state = await page.evaluate(() => {
			const cards = Array.from(document.querySelectorAll<HTMLElement>(".gx-track-card"));
			const selected = getComputedStyle(cards[0]);
			const idle = getComputedStyle(cards[1]);
			const activeButton = document.querySelector<HTMLElement>('button[aria-label="Stop following"]');
			const idleButton = document.querySelector<HTMLElement>('button[aria-label="Follow on map"]');
			if (!activeButton || !idleButton) throw new Error("Missing track action buttons");
			const activeBtn = getComputedStyle(activeButton);
			const idleBtn = getComputedStyle(idleButton);
			return {
				forced: matchMedia("(forced-colors: active)").matches,
				selectedOutline: `${selected.outlineStyle} ${selected.outlineWidth}`,
				idleOutline: `${idle.outlineStyle} ${idle.outlineWidth}`,
				activeBtnOutline: `${activeBtn.outlineStyle} ${activeBtn.outlineWidth}`,
				idleBtnOutline: `${idleBtn.outlineStyle} ${idleBtn.outlineWidth}`,
			};
		});
		expect(state.forced).toBe(true);
		expect(state.selectedOutline).toBe("solid 2px");
		expect(state.idleOutline).toBe("none 0px");
		expect(state.activeBtnOutline).toBe("solid 1px");
		expect(state.idleBtnOutline).toBe("none 0px");
		await page.getByRole("textbox", { name: "Search tracks" }).focus();
		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		const focusedBtnOutline = await page.evaluate(() => {
			const btn = document.querySelector<HTMLElement>('button[aria-label="Stop following"]');
			if (!btn) throw new Error("Missing Stop following button");
			const style = getComputedStyle(btn);
			return { active: document.activeElement === btn, outline: `${style.outlineStyle} ${style.outlineWidth}` };
		});
		expect(focusedBtnOutline).toEqual({ active: true, outline: "solid 2px" });
	} finally {
		await browser.close();
	}
}, 240_000);
