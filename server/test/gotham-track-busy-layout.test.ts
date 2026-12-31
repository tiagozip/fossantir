import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const css = (path: string) => Bun.file(resolve(import.meta.dir, path)).text();

test("a background refresh shows a small badge without shifting the track list", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-busy-layout-"));
	const browser = await chromium.launch();
	try {
		const path = resolve(import.meta.dir, "../../web/gotham/gaia-panels.tsx");
		await Bun.write(
			join(scratch, "preview.tsx"),
			`import {createRoot} from "react-dom/client";import {useState} from "react";import {TracksPanel} from ${JSON.stringify(path)};const tracks=[{key:"f/0",id:"0",name:"Van 0",type:"Van",source:"Fleet",lon:5,lat:50,updatedAt:"2026-11-29T20:00:00Z",stale:false,properties:[]}];const App=()=>{const [loading,setLoading]=useState(false);window.setLoading=setLoading;return <TracksPanel tracks={tracks} loading={loading} onRetry={()=>{}} onClose={()=>{}} onLayers={()=>{}} onFollow={()=>{}} onCenter={()=>{}}/>};createRoot(document.getElementById("root")).render(<App/>);`,
		);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const styles = (await Promise.all(["../../node_modules/@blueprintjs/core/lib/css/blueprint.css", "../../web/gotham/gotham.css", "../../web/gotham/gaia-track-card.css", "../../web/gotham/gaia-track-states.css"].map(css))).join("\n");
		const page = await browser.newPage({ viewport: { width: 400, height: 800 } });
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<html class="bp6-dark"><head><meta charset="utf-8"><style>${styles}</style></head><body class="bp6-dark" style="margin:0"><div id="root"></div><script src="/preview.js"></script></body></html>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.goto("http://localhost/preview");
		const heading = page.getByRole("heading", { name: "Van 0" });
		await heading.waitFor();
		const before = (await heading.boundingBox())?.y;
		await page.evaluate(() => (window as unknown as { setLoading: (v: boolean) => void }).setLoading(true));
		await page.waitForSelector(".gx-track-feed-badge");
		const during = (await heading.boundingBox())?.y;
		const badge = await page.locator(".gx-track-feed-badge").boundingBox();
		expect(badge?.width).toBeGreaterThanOrEqual(14);
		expect(badge?.height).toBeGreaterThanOrEqual(14);
		expect(await page.locator(".gx-track-feed-busy").getAttribute("title")).toBe("Updating tracks");
		await page.evaluate(() => (window as unknown as { setLoading: (v: boolean) => void }).setLoading(false));
		await page.waitForSelector(".gx-track-feed-badge", { state: "detached" });
		const after = (await heading.boundingBox())?.y;
		expect(during).toBe(before);
		expect(after).toBe(before);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
