import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const css = (path: string) => Bun.file(resolve(import.meta.dir, path)).text();

const gate = () => {
	let release = () => {};
	const promise = new Promise<void>((done) => {
		release = done;
	});
	return { promise, release };
};

test("keyboard saving a track to my objects keeps focus on its action", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-save-focus-"));
	const held = gate();
	const browser = await chromium.launch();
	try {
		const path = resolve(import.meta.dir, "../../web/gotham/gaia-panels.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {TracksPanel} from ${JSON.stringify(path)};const tracks=[{key:"fleet/1",id:"1",name:"Van 1",type:"Van",source:"Fleet",lon:5,lat:50,updatedAt:"2026-11-29T20:00:00Z",stale:false,properties:[]}];createRoot(document.getElementById("root")).render(<TracksPanel tracks={tracks} loading={false} onRetry={()=>{}} onClose={()=>{}} onLayers={()=>{}} onFollow={()=>{}} onCenter={()=>{}}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const styles = (await Promise.all(["../../node_modules/@blueprintjs/core/lib/css/blueprint.css", "../../web/gotham/gotham.css", "../../web/gotham/gaia-track-card.css", "../../web/gotham/gaia-track-states.css"].map(css))).join("\n");
		const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
		let writes = 0;
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<html class="bp6-dark"><head><meta charset="utf-8"><style>${styles}</style></head><body class="bp6-dark"><div id="root"></div><script src="/preview.js"></script></body></html>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
		await page.route("**/gotham/api/users/me/prefs/track-membership", async (route) => {
			writes += 1;
			if (writes === 1) await held.promise;
			await route.fulfill({ json: { trackIds: writes === 1 ? ["fleet/1"] : [] } });
		});
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.goto("http://localhost/preview");
		const add = page.getByRole("button", { name: "Add to my objects" });
		await add.waitFor();
		await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[aria-label="Add to my objects"]')?.disabled);
		await add.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[aria-label="Add to my objects"]')?.disabled === true);
		held.release();
		const remove = page.getByRole("button", { name: "Remove from my objects" });
		await remove.waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Remove from my objects");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-pressed"))).toBe("true");
		await page.keyboard.press("Enter");
		await page.getByRole("button", { name: "Add to my objects" }).waitFor();
		expect(writes).toBe(2);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Add to my objects");
	} finally {
		held.release();
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
