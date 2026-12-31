import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("typing immediately on assignee focus is not erased when the popover mounts", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-assignee-race-"));
	const browser = await chromium.launch();
	try {
		const component = resolve(import.meta.dir, "../../web/gotham/gaia-track-actions.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {TrackTaskDialog} from ${JSON.stringify(component)};createRoot(document.getElementById("root")).render(<TrackTaskDialog track={{key:"van/1",name:"Van 1",type:"Van",source:"Fleet",properties:[]}} onClose={()=>{}} onAssigned={()=>{}}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const css = await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		const page = await browser.newPage();
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<head><meta charset="utf-8"></head><body class="bp6-dark"><style>${css}</style><div id="root"></div><script src="/preview.js"></script></body>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [] } }));
		await page.goto("http://localhost/preview");
		await page.waitForSelector("#gx-track-task");
		await page.evaluate(() => {
			const input = document.querySelector<HTMLInputElement>('input[aria-label="Assignee"]');
			if (!input) throw new Error("missing assignee input");
			input.focus();
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
			setter?.call(input, "Remote match");
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		await page.getByText("No matching people", { exact: true }).waitFor({ timeout: 4000 });
		expect(await page.getByLabel("Assignee").inputValue()).toBe("Remote match");
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
