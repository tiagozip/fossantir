import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("Escape dismisses the assignee picker before the task dialog", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-assignee-escape-"));
	const browser = await chromium.launch();
	try {
		const component = resolve(import.meta.dir, "../../web/gotham/gaia-track-actions.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {TrackTaskDialog} from ${JSON.stringify(component)};createRoot(document.getElementById("root")).render(<TrackTaskDialog track={{key:"van/1",name:"Van 1",type:"Van",source:"Fleet",properties:[]}} onClose={()=>{document.body.dataset.closed="true"}} onAssigned={()=>{}}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
		const js = await result.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const css = await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		const page = await browser.newPage();
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<body class="bp6-dark"><style>${css}</style><div id="root"></div><script src="/preview.js"></script></body>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [{ id: "alex", username: "alex", displayName: "Alex Rivera", email: "alex@example.com", initials: "AR" }] } }));
		await page.goto("http://localhost/preview");
		const assignee = page.getByLabel("Assignee");
		await assignee.fill("Alex");
		await page.getByRole("option", { name: /Alex Rivera/ }).waitFor();
		await assignee.press("ArrowDown");
		expect(await assignee.getAttribute("aria-expanded")).toBe("true");
		expect(await assignee.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.getByRole("option", { name: /Alex Rivera/ }).locator(".bp6-active").count()).toBe(1);
		await page.keyboard.press("Escape");
		expect(await page.locator("#gx-track-task").count()).toBe(1);
		expect(await page.locator("body").getAttribute("data-closed")).toBeNull();
		expect(await assignee.getAttribute("aria-expanded")).toBe("false");
		expect(await page.locator("#gx-track-task").evaluate((element) => element === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
