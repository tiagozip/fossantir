import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const component = process.env.TRACKS_PANEL_COMPONENT ?? resolve(import.meta.dir, "../../web/gotham/gaia-panels.tsx");
const hasPanel = (await Bun.file(component).text()).includes("export const TracksPanel =");

test.skipIf(!hasPanel)("clearing an empty track search returns keyboard focus to Search tracks", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-clear-focus-"));
	const browser = await chromium.launch();
	try {
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {TracksPanel} from ${JSON.stringify(component)};const track={key:"fleet/5",id:"5",name:"Van 5",type:"Van",source:"Fleet",lon:5,lat:50,updatedAt:"2026-11-29T20:00:00Z",stale:false,properties:[]};createRoot(document.getElementById("root")).render(<TracksPanel tracks={[track]} loading={false} onRetry={()=>{}} onClose={()=>{}} onLayers={()=>{}} onFollow={()=>{}} onCenter={()=>{}}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const page = await browser.newPage();
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: '<head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div><script src="/preview.js"></script></body>' }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.goto("http://localhost/preview");
		await page.getByRole("textbox", { name: "Search tracks" }).fill("No such van");
		await page.getByRole("button", { name: "Clear filters", exact: true }).focus();
		await page.keyboard.press("Enter");
		await page.getByText("Van 5", { exact: true }).waitFor();
		expect(await page.getByRole("button", { name: "Clear filters", exact: true }).count()).toBe(0);
		expect(await page.getByRole("textbox", { name: "Search tracks" }).inputValue()).toBe("");
		expect(await page.getByRole("textbox", { name: "Search tracks" }).evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
