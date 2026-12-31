import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("retry exposes pending state while retaining stale positions and completes with new positions", async () => {
	const dir = mkdtempSync(join(tmpdir(), "gaia-live-retry-"));
	const browser = await chromium.launch();
	try {
		const live = resolve(import.meta.dir, "../../web/gotham/live.tsx");
		await Bun.write(join(dir, "preview.tsx"), `import {useState} from "react";import {createRoot} from "react-dom/client";import {useLiveData} from ${JSON.stringify(live)};const sources=[{id:"fleet",name:"Fleet",kind:"csv",refreshSeconds:600,color:"blue",icon:"truck",builtin:false}];const App=()=>{const [retry,setRetry]=useState(0);const data=useLiveData(sources,{lat:0,lon:0,km:10},retry).fleet;return <><output>{JSON.stringify(data||{})}</output><button onClick={()=>setRetry(n=>n+1)}>Retry</button></>};createRoot(document.getElementById("root")).render(<App/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(dir, "node_modules"));
		const build = await Bun.build({ entrypoints: [join(dir, "preview.tsx")], target: "browser", format: "iife" });
		const js = await build.outputs.find((o) => o.path.endsWith(".js"))?.text();
		if (!build.success || !js) throw new Error(build.logs.join("\n"));
		const page = await browser.newPage();
		let attempts = 0;
		const completeRefresh = Promise.withResolvers<void>();
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<div id="root"></div><script>${js}</script>` }));
		await page.route("**/gotham/api/live/sources/fleet/data", async (route) => {
			attempts++;
			if (attempts === 1) return route.fulfill({ json: { id: "fleet", kind: "csv", fetchedAt: "2026-01-01T00:00:00Z", features: [{ id: "5" }] } });
			if (attempts === 2) return route.fulfill({ status: 503 });
			await completeRefresh.promise;
			return route.fulfill({ json: { id: "fleet", kind: "csv", fetchedAt: "2026-01-01T00:01:00Z", features: [{ id: "6" }] } });
		});
		await page.goto("http://localhost/preview");
		await page.getByText('"id":"5"', { exact: false }).waitFor();
		await page.getByRole("button", { name: "Retry" }).click();
		await page.getByText('"error":"503"', { exact: false }).waitFor();
		const failed = JSON.parse(await page.locator("output").innerText());
		expect(failed.features[0].id).toBe("5");
		expect(failed.stale).toBe(true);
		await page.getByRole("button", { name: "Retry" }).click();
		await page.waitForFunction(() => document.querySelector("output")?.textContent?.includes('"loading":true'));
		const pending = JSON.parse(await page.locator("output").innerText());
		expect(pending.error).toBe("503");
		expect(pending.features[0].id).toBe("5");
		completeRefresh.resolve();
		await page.waitForFunction(() => document.querySelector("output")?.textContent?.includes('"id":"6"'));
		const refreshed = JSON.parse(await page.locator("output").innerText());
		expect(refreshed.loading).toBe(false);
		expect(refreshed.error).toBeUndefined();
		expect(attempts).toBe(3);
	} finally {
		await browser.close();
		rmSync(dir, { recursive: true, force: true });
	}
}, 240_000);
