import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("changing assignee search removes old options before the next response", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-assignee-stale-"));
	const browser = await chromium.launch();
	const pending = Promise.withResolvers<void>();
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
		await page.route("**/gotham/api/users?*", async (route) => {
			const query = new URL(route.request().url()).searchParams.get("q");
			if (query === "Nobody") await pending.promise;
			await route.fulfill({ json: { data: query === "Nobody" ? [] : [{ id: "alex", username: "alex", displayName: "Alex Rivera", email: "alex@example.com", initials: "AR" }] } });
		});
		await page.goto("http://localhost/preview");
		await page.getByLabel("Assignee").fill("Alex");
		await page.getByRole("option", { name: /Alex Rivera/ }).waitFor();
		await page.getByLabel("Assignee").fill("Nobody");
		await page.getByText("Loading people", { exact: true }).waitFor({ timeout: 5000 });
		expect(await page.getByRole("option", { name: /Alex Rivera/ }).count()).toBe(0);
		expect(await page.getByText("No matching people", { exact: true }).count()).toBe(0);
		pending.resolve();
		await page.getByText("No matching people", { exact: true }).waitFor();
		expect(await page.getByText("Loading people", { exact: true }).count()).toBe(0);
		expect(await page.getByRole("button", { name: "Assign task", exact: true }).isDisabled()).toBe(true);
	} finally {
		pending.resolve();
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
