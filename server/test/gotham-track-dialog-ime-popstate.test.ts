import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const scratch = mkdtempSync(join(tmpdir(), "track-dialog-ime-popstate-"));
const component = resolve(import.meta.dir, "../../web/gotham/gaia-track-actions.tsx");
await Bun.write(
	join(scratch, "preview.tsx"),
	`import {useState} from "react";import {createRoot} from "react-dom/client";import {TrackTaskDialog} from ${JSON.stringify(component)};const App=()=>{const [open,setOpen]=useState(true);return <><button id="trigger" onClick={()=>setOpen(true)}>Assign task</button>{open&&<TrackTaskDialog track={{key:"van/1",name:"Van 1",type:"Van",source:"Fleet",lon:5,lat:50,updatedAt:"2026-11-29T20:00:00Z",stale:false,properties:[]}} onClose={()=>setOpen(false)} onAssigned={()=>setOpen(false)}/>}</>};createRoot(document.getElementById("root")).render(<App/>);`,
);
symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
const built = await Bun.build({
	entrypoints: [join(scratch, "preview.tsx")],
	target: "browser",
	format: "iife",
	define: { "process.env.NODE_ENV": '"production"' },
});
const js = await built.outputs.find((o) => o.path.endsWith(".js"))?.text();
const css = await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
rmSync(scratch, { recursive: true, force: true });
if (!built.success || !js) throw new Error(built.logs.join("\n"));

test("task dialog ignores IME Escape in task and assignee inputs and closes on idle popstate", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
		const user = { id: "u-1", username: "alex", displayName: "Alex Rivera", email: "alex@example.com", initials: "AR" };
		let releaseSubmit!: () => void;
		const submitGate = new Promise<void>((resolveGate) => {
			releaseSubmit = resolveGate;
		});
		let attempts = 0;
		await page.route("http://localhost/preview", (route) =>
			route.fulfill({
				contentType: "text/html",
				body: `<body class="bp6-dark"><style>${css}</style><div id="root"></div><script src="/preview.js"></script></body>`,
			}),
		);
		await page.route("http://localhost/preview.js", (route) =>
			route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }),
		);
		await page.route("**/gotham/api/users?*", (route) => route.fulfill({ json: { data: [user] } }));
		await page.route("**/gotham/api/users/resolve", (route) => route.fulfill({ json: { data: { "u-1": user } } }));
		await page.route("**/api/v2/ontologies/default/actions/create-tasks/apply", async (route) => {
			attempts += 1;
			if (attempts === 1) await submitGate;
			await route.fulfill({ status: 500, json: {} });
		});
		await page.goto("http://localhost/preview");
		const taskInput = page.locator("#gx-track-task");
		await taskInput.waitFor();
		await taskInput.fill("Inspect battery");
		await taskInput.evaluate((el) => {
			el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
			el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true }));
		});
		expect(await taskInput.count()).toBe(1);
		expect(await taskInput.inputValue()).toBe("Inspect battery");

		const assignee = page.getByRole("combobox", { name: "Assignee" });
		await assignee.fill("Alex");
		await page.getByRole("option", { name: /Alex Rivera/ }).waitFor();
		await assignee.focus();
		expect(await assignee.getAttribute("aria-expanded")).toBe("true");
		await assignee.evaluate((el) => {
			el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
			el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true }));
		});
		expect(await assignee.getAttribute("aria-expanded")).toBe("true");
		expect(await assignee.evaluate((el) => document.activeElement === el)).toBe(true);

		await page.getByRole("option", { name: /Alex Rivera/ }).click();
		await page.getByRole("dialog", { name: "Assign task" }).getByRole("button", { name: "Assign task", exact: true }).click();
		await page.waitForFunction(() => document.querySelector("fieldset")?.hasAttribute("disabled") === true);
		await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")));
		expect(await taskInput.count()).toBe(1);
		releaseSubmit();
		await taskInput.waitFor({ state: "detached" });
		expect(await taskInput.count()).toBe(0);
		expect(await page.getByRole("alert").count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);
