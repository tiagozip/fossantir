import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("track menu ignores composing navigation keys and retains ordinary keyboard navigation", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-menu-ime-"));
	const browser = await chromium.launch();
	try {
		const component = resolve(import.meta.dir, "../../web/gotham/gaia-track-menu.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {MenuItem} from "@blueprintjs/core";import {createRoot} from "react-dom/client";import {TrackActionMenu,TrackMenuButton} from ${JSON.stringify(component)};createRoot(document.getElementById("root")).render(<TrackMenuButton name="Van 1" menu={<TrackActionMenu><MenuItem text="Center on map"/><MenuItem text="Follow on map"/><MenuItem text="Assign task"/></TrackActionMenu>}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
		const js = await result.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const css = await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		const page = await browser.newPage();
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<html class="bp6-dark"><body class="bp6-dark"><style>${css}</style><div id="root"></div><script>${js}</script></body></html>` }));
		await page.goto("http://localhost/preview");
		await page.getByRole("button", { name: "More actions for Van 1" }).click();
		const first = page.getByRole("menuitem", { name: "Center on map" });
		await page.waitForFunction(() => document.activeElement?.textContent === "Center on map");
		for (const init of [{ key: "ArrowDown", isComposing: true }, { key: "End", keyCode: 229 }]) {
			const canceled = await first.evaluate((element, options) => !element.dispatchEvent(new KeyboardEvent("keydown", { ...options, bubbles: true, cancelable: true })), init);
			expect(canceled).toBe(false);
			expect(await first.evaluate((element) => document.activeElement === element)).toBe(true);
		}
		await page.keyboard.press("End");
		expect(await page.getByRole("menuitem", { name: "Assign task" }).evaluate((element) => document.activeElement === element)).toBe(true);
		await page.keyboard.press("ArrowUp");
		expect(await page.getByRole("menuitem", { name: "Follow on map" }).evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
});
