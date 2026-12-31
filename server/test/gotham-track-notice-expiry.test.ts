import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { pauseSoon } from "./clock-pause";

test("track confirmations expire but failures stay until the next action", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-notice-expiry-"));
	const browser = await chromium.launch();
	try {
		const path = resolve(import.meta.dir, "../../web/gotham/gaia-panels.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {TracksPanel} from ${JSON.stringify(path)};const tracks=[0,1].map(id=>({key:"f/"+id,id:String(id),name:"Van "+id,type:"Van",source:"Fleet",lon:5,lat:50,updatedAt:"2026-11-29T20:00:00Z",stale:false,properties:[]}));createRoot(document.getElementById("root")).render(<TracksPanel tracks={tracks} loading={false} onRetry={()=>{}} onClose={()=>{}} onLayers={()=>{}} onFollow={()=>{}} onCenter={()=>{}}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const page = await browser.newPage({ viewport: { width: 400, height: 700 } });
		await page.clock.install();
		let writes = 0;
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: '<html><body><div id="root"></div><script src="/preview.js"></script></body></html>' }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
		await page.route("**/gotham/api/users/me/prefs/track-membership", (route) => {
			writes += 1;
			if (writes === 3) return route.fulfill({ status: 500, json: {} });
			return route.fulfill({ json: { trackIds: writes === 1 ? ["f/0"] : writes === 2 ? ["f/0", "f/1"] : ["f/1"] } });
		});
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.goto("http://localhost/preview");
		await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[aria-label="Add to my objects"]')?.disabled);
		await pauseSoon(page);
		await page.getByRole("button", { name: "Add to my objects" }).first().click();
		await page.getByText("Added to my objects.").waitFor();
		await page.clock.runFor(3000);
		expect(await page.getByText("Added to my objects.").count()).toBe(1);
		await page.getByRole("button", { name: "Add to my objects" }).click();
		await page.waitForFunction(() => document.querySelectorAll('[aria-label="Remove from my objects"]').length === 2);
		await page.clock.runFor(1500);
		expect(await page.getByText("Added to my objects.").count()).toBe(1);
		await page.clock.runFor(3000);
		expect(await page.getByText("Added to my objects.").count()).toBe(0);
		await page.getByRole("button", { name: "Remove from my objects" }).first().click();
		await page.getByText("Could not save my objects. Try again.").waitFor();
		await page.clock.runFor(60000);
		expect(await page.getByText("Could not save my objects. Try again.").count()).toBe(1);
		await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[aria-label="Remove from my objects"]')?.disabled);
		await page.getByRole("button", { name: "Remove from my objects" }).first().click();
		await page.getByText("Removed from my objects.").waitFor();
		expect(await page.getByText("Could not save my objects. Try again.").count()).toBe(0);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
