import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("showing more tracks keeps keyboard focus inside the list", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-more-focus-"));
	const browser = await chromium.launch();
	try {
		const path = resolve(import.meta.dir, "../../web/gotham/gaia-panels.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {TracksPanel} from ${JSON.stringify(path)};const tracks=Array.from({length:120},(_,i)=>({key:"fleet/"+i,id:String(i),name:"Van "+i,type:"Van",source:"Fleet",lon:5,lat:50,updatedAt:"2026-11-29T20:00:00Z",stale:false,properties:[]}));createRoot(document.getElementById("root")).render(<TracksPanel tracks={tracks} loading={false} onRetry={()=>{}} onClose={()=>{}} onLayers={()=>{}} onFollow={()=>{}} onCenter={()=>{}}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: '<head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div><script src="/preview.js"></script></body>' }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.goto("http://localhost/preview");
		const more = page.getByRole("button", { name: "Show more tracks", exact: true });
		await more.focus();
		await page.keyboard.press("Enter");
		await page.getByText("Van 50", { exact: true }).waitFor();
		expect(await page.getByRole("button", { name: "Follow on map" }).count()).toBe(100);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Follow on map");
		expect(await page.evaluate(() => document.activeElement?.closest(".gx-track-card")?.textContent?.includes("Van 50"))).toBe(true);
		await more.focus();
		await page.keyboard.press("Enter");
		await page.getByText("Van 119", { exact: true }).waitFor();
		expect(await more.count()).toBe(0);
		expect(await page.evaluate(() => document.activeElement?.closest(".gx-track-card")?.textContent?.includes("Van 100"))).toBe(true);
		const search = page.getByRole("textbox", { name: "Search tracks" });
		await search.fill("Van 119");
		expect(await page.getByRole("button", { name: "Follow on map" }).count()).toBe(1);
		expect(await page.getByText("Van 119", { exact: true }).count()).toBe(1);
		await search.fill("");
		expect(await page.getByRole("button", { name: "Follow on map" }).count()).toBe(50);
		expect(await more.count()).toBe(1);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
