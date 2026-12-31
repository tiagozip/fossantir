import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const css = (path: string) => Bun.file(resolve(import.meta.dir, path)).text();

test("more actions trigger shows an open state while its menu is open", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-menu-open-"));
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
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<html class="bp6-dark"><head><meta charset="utf-8"><style>${styles}</style></head><body class="bp6-dark"><div id="root"></div><script src="/preview.js"></script></body></html>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.goto("http://localhost/preview");
		const more = page.getByRole("button", { name: "More actions for Van 1" });
		await more.waitFor();
		const surface = () => more.evaluate((el) => getComputedStyle(el).backgroundColor);
		const closed = await surface();
		expect(await more.getAttribute("aria-expanded")).toBe("false");
		expect(await more.evaluate((el) => el.classList.contains("bp6-active"))).toBe(false);
		await more.click();
		await page.getByRole("menuitem", { name: "Assign task" }).waitFor();
		expect(await more.getAttribute("aria-expanded")).toBe("true");
		expect(await more.evaluate((el) => el.classList.contains("bp6-active"))).toBe(true);
		const open = await surface();
		expect(open).not.toBe(closed);
		expect(open).not.toBe("rgba(0, 0, 0, 0)");
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Assign task" }).waitFor({ state: "detached" });
		expect(await more.getAttribute("aria-expanded")).toBe("false");
		expect(await more.evaluate((el) => el.classList.contains("bp6-active"))).toBe(false);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("More actions for Van 1");
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
