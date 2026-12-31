import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const css = (path: string) => Bun.file(resolve(import.meta.dir, path)).text();

test("track spinners slow or stop under reduced motion", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-reduced-motion-"));
	const browser = await chromium.launch();
	try {
		const path = resolve(import.meta.dir, "../../web/gotham/gaia-panels.tsx");
		await Bun.write(
			join(scratch, "preview.tsx"),
			`import {createRoot} from "react-dom/client";import {TracksPanel} from ${JSON.stringify(path)};const tracks=[{key:"f/0",id:"0",name:"Van 0",type:"Van",source:"Fleet",lon:5,lat:50,updatedAt:"2026-11-29T20:00:00Z",stale:false,properties:[]}];const empty=new URLSearchParams(location.search).has("empty");createRoot(document.getElementById("root")).render(<TracksPanel tracks={empty?[]:tracks} loading onRetry={()=>{}} onClose={()=>{}} onLayers={()=>{}} onFollow={()=>{}} onCenter={()=>{}}/>);`,
		);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const styles = (await Promise.all(["../../node_modules/@blueprintjs/core/lib/css/blueprint.css", "../../web/gotham/gotham.css", "../../web/gotham/gaia-track-card.css", "../../web/gotham/gaia-track-states.css"].map(css))).join("\n");
		const measure = async (reducedMotion: "reduce" | "no-preference", empty: boolean) => {
			const page = await browser.newPage({ viewport: { width: 320, height: 600 }, reducedMotion });
			await page.route("http://localhost/preview**", (route) => route.fulfill({ contentType: "text/html", body: `<html class="bp6-dark"><head><meta charset="utf-8"><style>${styles}</style></head><body class="bp6-dark"><div id="root"></div><script src="/preview.js"></script></body></html>` }));
			await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
			await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
			await page.goto(`http://localhost/preview${empty ? "?empty" : ""}`);
			await page.waitForSelector(".bp6-spinner-animation");
			const value = await page.locator(".bp6-spinner-animation").first().evaluate((element) => {
				const style = getComputedStyle(element);
				return { name: style.animationName, duration: style.animationDuration };
			});
			await page.close();
			return value;
		};
		const busyMotion = await measure("no-preference", false);
		expect(busyMotion.name).toBe("pt-spinner-animation");
		expect(busyMotion.duration).toBe("0.5s");
		expect((await measure("reduce", false)).name).toBe("none");
		const loadingMotion = await measure("no-preference", true);
		expect(loadingMotion.duration).toBe("0.5s");
		const loadingReduced = await measure("reduce", true);
		expect(loadingReduced.name).toBe("pt-spinner-animation");
		expect(loadingReduced.duration).toBe("2s");
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
