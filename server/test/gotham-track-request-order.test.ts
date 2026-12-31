import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("deferred add completes before a later track task opens", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-request-order-"));
	const held = Promise.withResolvers<void>();
	const writes: string[] = [];
	const browser = await chromium.launch();
	try {
		const panels = resolve(import.meta.dir, "../../web/gotham/gaia-panels.tsx");
		const requests = resolve(import.meta.dir, "../../web/gotham/gaia-track-requests.ts");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {useReducer} from "react";import {TracksPanel} from ${JSON.stringify(panels)};import {trackRequests} from ${JSON.stringify(requests)};const tracks=[1,2].map(id=>({key:"fleet/"+id,id:String(id),name:"Van "+id,type:"Van",source:"Fleet",lon:5,lat:50,stale:false,properties:[]}));function App(){const [queue,dispatch]=useReducer(trackRequests,[]);const request=queue[0];return <><button onClick={()=>dispatch({type:"enqueue",request:{key:"fleet/2",action:"add",nonce:1}})}>Marker add</button><button onClick={()=>dispatch({type:"enqueue",request:{key:"fleet/2",action:"task",nonce:1}})}>Marker task</button><TracksPanel tracks={tracks} request={request} onRequestDone={()=>dispatch({type:"done",request})} loading={false} onRetry={()=>{}} onClose={()=>{}} onLayers={()=>{}} onFollow={()=>{}} onCenter={()=>{}}/></>};createRoot(document.getElementById("root")).render(<App/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const js = await result.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const styles = (await Promise.all(["../../node_modules/@blueprintjs/core/lib/css/blueprint.css", "../../web/gotham/gotham.css", "../../web/gotham/gaia-track-card.css", "../../web/gotham/gaia-track-states.css"].map((path) => Bun.file(resolve(import.meta.dir, path)).text()))).join("\n");
		const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<html class="bp6-dark"><head><meta charset="utf-8"><style>${styles}</style></head><body class="bp6-dark"><div id="root"></div><script src="/preview.js"></script></body></html>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript", body: js }));
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.route("**/gotham/api/users/me/prefs/track-membership", async (route) => {
			const { key } = route.request().postDataJSON();
			writes.push(key);
			if (writes.length === 1) await held.promise;
			return route.fulfill({ json: { trackIds: [...writes] } });
		});
		await page.goto("http://localhost/preview");
		const first = page.locator(".gx-track-context").filter({ has: page.getByRole("heading", { name: "Van 1", exact: true }) });
		await first.getByRole("button", { name: "Add to my objects" }).click();
		await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('.gx-track-context button[aria-label="Add to my objects"]')?.disabled === true);
		await page.getByRole("button", { name: "Marker add", exact: true }).click();
		await page.getByRole("button", { name: "Marker task", exact: true }).click();
		expect(await page.getByRole("dialog").count()).toBe(0);
		held.resolve();
		await page.getByRole("dialog", { name: "Assign task" }).waitFor();
		expect(writes).toEqual(["fleet/1", "fleet/2"]);
		expect(await page.getByRole("dialog", { name: "Assign task" }).textContent()).toContain("Van 2");
		expect(await page.getByRole("button", { name: "Remove from my objects" }).count()).toBe(2);
	} finally {
		held.resolve();
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
