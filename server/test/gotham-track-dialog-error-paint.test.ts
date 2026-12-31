import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("a failed task assignment paints its alert apart from ordinary dialog text", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-dialog-error-paint-"));
	const browser = await chromium.launch();
	try {
		const component = resolve(import.meta.dir, "../../web/gotham/gaia-track-actions.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {TrackTaskDialog} from ${JSON.stringify(component)};createRoot(document.getElementById("root")).render(<TrackTaskDialog track={{key:"fleet/1",name:"Delivery van 12",type:"Van",source:"Fleet",properties:[]}} onClose={()=>{}} onAssigned={()=>{}}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
		const js = await result.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const core = await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		const app = await Bun.file(resolve(import.meta.dir, "../../web/gotham/gotham.css")).text();
		const own = (await result.outputs.find((output) => output.path.endsWith(".css"))?.text()) ?? "";
		const page = await browser.newPage({ viewport: { width: 640, height: 600 } });
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<html class="bp6-dark"><body class="bp6-dark"><style>${core}${app}${own}</style><div id="root"></div><script src="/preview.js"></script></body></html>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript", body: js }));
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [{ id: "u1", username: "sam", displayName: "Sam Okoro", email: "sam@example.com" }] } }));
		await page.route("**/ontologies/default/actions/create-tasks/apply", (route) => route.fulfill({ status: 500, json: {} }));
		await page.goto("http://localhost/preview");
		await page.locator("#gx-track-task").waitFor();
		await page.locator("#gx-track-task").fill("Check van battery");
		const assignee = page.getByRole("combobox", { name: "Assignee" });
		await assignee.fill("Sam");
		await page.getByRole("option", { name: /Sam Okoro/ }).first().click();
		const submit = page.getByRole("button", { name: "Assign task", exact: true });
		await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled === false);
		await submit.click();
		const alert = page.locator('[role="alert"]');
		await alert.waitFor();
		expect(await alert.textContent()).toBe("Could not assign the task. Try again.");
		const paint = await alert.evaluate((element) => {
			const body = element.closest(".bp6-dialog-body");
			const plain = body?.querySelector("p:not([role=alert])");
			return { alert: getComputedStyle(element).color, plain: plain ? getComputedStyle(plain).color : "" };
		});
		expect(paint.alert).toBe("rgb(231, 106, 110)");
		expect(paint.plain).not.toBe("");
		expect(paint.alert).not.toBe(paint.plain);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
