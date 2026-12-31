import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("task dialog contains long feed names and remains usable in a narrow viewport", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-dialog-layout-"));
	const browser = await chromium.launch();
	try {
		const component = resolve(import.meta.dir, "../../web/gotham/gaia-track-actions.tsx");
		const name = `Delivery van ${"a".repeat(1000)}`;
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {TrackTaskDialog} from ${JSON.stringify(component)};createRoot(document.getElementById("root")).render(<TrackTaskDialog track={{key:"fleet/1",name:${JSON.stringify(name)},type:"Van",source:"Fleet",properties:[]}} onClose={()=>{document.body.dataset.closed="true"}} onAssigned={()=>{}}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
		const js = await result.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const core = await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		const app = await Bun.file(resolve(import.meta.dir, "../../web/gotham/gotham.css")).text();
		const own = await result.outputs.find((output) => output.path.endsWith(".css"))?.text() ?? "";
		const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<html class="bp6-dark"><body class="bp6-dark"><style>${core}${app}${own}</style><div id="root"></div><script src="/preview.js"></script></body></html>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript", body: js }));
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [] } }));
		await page.goto("http://localhost/preview");
		await page.locator("#gx-track-task").waitFor();
		await page.waitForTimeout(350);
		const bounds = await page.locator(".bp6-dialog").evaluate((element) => {
			const rect = element.getBoundingClientRect();
			return { left: rect.left, right: rect.right, width: element.clientWidth, scrollWidth: element.scrollWidth };
		});
		expect(bounds.left).toBeGreaterThanOrEqual(0);
		expect(bounds.right).toBeLessThanOrEqual(320);
		expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.width);
		await page.locator("#gx-track-task").fill("Check van battery");
		expect(await page.locator("#gx-track-task").inputValue()).toBe("Check van battery");
		await page.setViewportSize({ width: 320, height: 220 });
		const shortBounds = await page.locator(".bp6-dialog").evaluate((element) => {
			const rect = element.getBoundingClientRect();
			return { top: rect.top, bottom: rect.bottom, scrollHeight: element.scrollHeight, height: element.clientHeight };
		});
		expect(shortBounds.top).toBeGreaterThanOrEqual(0);
		expect(shortBounds.bottom).toBeLessThanOrEqual(220);
		expect(shortBounds.scrollHeight).toBeGreaterThan(shortBounds.height);
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(await page.locator("body").getAttribute("data-closed")).toBe("true");
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
