import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("failed track retries return lost focus without stealing newer focus", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-retry-focus-"));
	const browser = await chromium.launch();
	try {
		const component = resolve(import.meta.dir, "../../web/gotham/gaia-track-states.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {useState} from "react";
import {createRoot} from "react-dom/client";
import {TrackPanelState,TrackFeedNotice,TrackPrefsNotice} from ${JSON.stringify(component)};
const states={empty:TrackPanelState,retained:TrackFeedNotice,prefs:TrackPrefsNotice};
const State=states[new URLSearchParams(location.search).get("state")];
const App=()=>{const [loading,setLoading]=useState(false);const retry=async()=>{setLoading(true);await fetch("/retry");setLoading(false)};return <><button>Other action</button><button onClick={retry}>Automatic refresh</button><main>Map background</main><State error="Feed unavailable" loading={loading} onRetry={retry}/></>};
createRoot(document.getElementById("root")).render(<App/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const bundle = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
		const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!bundle.success || !js) throw new Error(bundle.logs.join("\n"));
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		const core = await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		const page = await browser.newPage({ viewport: { width: 240, height: 320 } });
		await page.route("http://localhost/preview?state=*", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><body class="bp6-dark"><style>${core}${own}</style><div id="root"></div><script src="/preview.js"></script></body>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript", body: js }));
		let response = Promise.withResolvers<void>();
		await page.route("http://localhost/retry", async (route) => {
			await response.promise;
			await route.fulfill({ status: 503 });
		});
		for (const [index, state] of ["empty", "retained", "prefs"].entries()) {
			await page.goto(`http://localhost/preview?state=${state}`);
			const retry = page.getByRole("button", { name: "Try again" });
			const other = page.getByRole("button", { name: "Other action" });
			await retry.focus();
			await page.keyboard.press(index % 2 === 0 ? "Enter" : "Space");
			await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[role="alert"] button')?.disabled);
			response.resolve();
			await page.waitForFunction(() => document.activeElement === document.querySelector('[role="alert"] button'), undefined, { timeout: 2000 });
			expect(await retry.isEnabled()).toBe(true);

			response = Promise.withResolvers<void>();
			await page.keyboard.press(index % 2 === 0 ? "Space" : "Enter");
			await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[role="alert"] button')?.disabled);
			await other.focus();
			response.resolve();
			await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[role="alert"] button')?.disabled === false);
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			expect(await other.evaluate((element) => element === document.activeElement)).toBe(true);
			response = Promise.withResolvers<void>();
			await retry.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[role="alert"] button')?.disabled);
			await page.getByRole("main").click();
			response.resolve();
			await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[role="alert"] button')?.disabled === false);
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
			response = Promise.withResolvers<void>();

			await retry.focus();
			await page.keyboard.press("Shift+Tab");
			await page.keyboard.press("Shift+Tab");
			expect(await other.evaluate((element) => element === document.activeElement)).toBe(true);
			await other.evaluate((element: HTMLElement) => element.blur());
			await page.getByRole("button", { name: "Automatic refresh" }).evaluate((element: HTMLButtonElement) => element.click());
			await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[role="alert"] button')?.disabled);
			response.resolve();
			await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[role="alert"] button')?.disabled === false);
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
			response = Promise.withResolvers<void>();
		}
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
