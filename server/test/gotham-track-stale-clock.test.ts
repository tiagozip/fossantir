import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { collectTracks } from "../../web/gotham/gaia-tracks";
import type { LiveData, LiveSource } from "../../web/gotham/live";

test("tracks carry the moment they stop being fresh", () => {
	const now = Date.parse("2026-11-29T20:00:00Z");
	const source: LiveSource = { id: "fleet", name: "Fleet", kind: "csv", refreshSeconds: 20, color: "blue", icon: "truck", builtin: false };
	const feed: LiveData = { id: "fleet", kind: "csv", fetchedAt: new Date(now).toISOString(), features: [{ id: "1", name: "Van 1", source: "fleet", props: { updated_at: "2026-11-29T19:59:50Z" }, geometry: { type: "Point", coordinates: [5, 50] } }] };
	const [track] = collectTracks([source], { fleet: feed }, now);
	expect(track.stale).toBe(false);
	expect(track.staleAt).toBe(Date.parse("2026-11-29T19:59:50Z") + 40000);
});

test("a live badge turns stale on time when no new position arrives", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-stale-clock-"));
	const browser = await chromium.launch();
	try {
		const path = resolve(import.meta.dir, "../../web/gotham/gaia-panels.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {TracksPanel} from ${JSON.stringify(path)};const at=Date.now();window.trackAt=at;const tracks=[{key:"f/0",id:"0",name:"Van 0",type:"Van",source:"Fleet",lon:5,lat:50,updatedAt:"2026-11-29T20:00:00Z",stale:false,staleAt:at+60000,properties:[]},{key:"f/1",id:"1",name:"Crew 1",type:"Crew",source:"Fleet",lon:5,lat:50,updatedAt:"2026-11-29T20:00:00Z",stale:false,staleAt:at+180000,properties:[]}];createRoot(document.getElementById("root")).render(<TracksPanel tracks={tracks} loading={false} onRetry={()=>{}} onClose={()=>{}} onLayers={()=>{}} onFollow={()=>{}} onCenter={()=>{}}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const page = await browser.newPage({ viewport: { width: 400, height: 700 } });
		await page.clock.install({ time: new Date("2026-11-29T20:00:05Z") });
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: '<html><body><div id="root"></div><script src="/preview.js"></script></body></html>' }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.goto("http://localhost/preview");
		const badge = (name: string) => page.locator("article", { has: page.getByRole("heading", { name }) }).locator(".gx-track-card-status");
		await badge("Van 0").waitFor();
		expect(await badge("Van 0").innerText()).toBe("Live");
		expect(await badge("Crew 1").innerText()).toBe("Live");
		const at = await page.evaluate(() => (window as unknown as { trackAt: number }).trackAt);
		await page.clock.pauseAt(at + 30000);
		expect(await badge("Van 0").innerText()).toBe("Live");
		await page.clock.runFor(31000);
		expect(await badge("Van 0").innerText()).toBe("Stale");
		expect(await badge("Crew 1").innerText()).toBe("Live");
		await page.clock.runFor(120000);
		expect(await badge("Crew 1").innerText()).toBe("Stale");
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
