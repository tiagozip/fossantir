import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const playwrightPath = new URL("../../node_modules/playwright/index.mjs", import.meta.url).pathname;

test("task dialog restores keyboard focus unless the parent has moved it under StrictMode", async () => {
	const { chromium } = await import(playwrightPath);
	const scratch = mkdtempSync(join(tmpdir(), "track-dialog-return-focus-"));
	const browser = await chromium.launch();
	try {
		const component = new URL("../../web/gotham/gaia-track-actions.tsx", import.meta.url).pathname;
		await Bun.write(join(scratch, "preview.tsx"), `import {StrictMode,useLayoutEffect,useState} from "react";import {createRoot} from "react-dom/client";import {TrackTaskDialog} from ${JSON.stringify(component)};const App=()=>{const [open,setOpen]=useState(false);const [closes,setCloses]=useState(0);useLayoutEffect(()=>{if(!open&&closes===3)document.getElementById("other").focus()},[open,closes]);return <><button id="assign" onClick={()=>setOpen(true)}>Assign task</button><button id="other">Another action</button>{open&&<TrackTaskDialog track={{key:"van-12",name:"Delivery van 12",type:"Delivery van",source:"Dispatch",properties:[]}} onClose={()=>{setOpen(false);setCloses(closes+1)}} onAssigned={()=>setOpen(false)}/>}</>};createRoot(document.getElementById("root")).render(<StrictMode><App/></StrictMode>);`);
		symlinkSync(new URL("../../node_modules", import.meta.url).pathname, join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
		expect(result.success).toBe(true);
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		const css = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		const page = await browser.newPage();
		await page.route("http://localhost/preview", (route: { fulfill: (args: unknown) => unknown }) => route.fulfill({ contentType: "text/html", body: `<body class="bp6-dark"><style>${css}</style><div id="root"></div><script>${js}</script></body>` }));
		await page.goto("http://localhost/preview");
		await page.locator("#assign").focus();
		await page.keyboard.press("Enter");
		await page.waitForSelector("#gx-track-task");
		await page.waitForTimeout(350);
		expect(await page.locator("#gx-track-task").evaluate((el: HTMLElement) => el === document.activeElement)).toBe(true);
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.waitForTimeout(350);
		expect(await page.locator("#gx-track-task").count()).toBe(0);
		expect(await page.locator("#assign").evaluate((el: HTMLElement) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await page.waitForSelector("#gx-track-task");
		await page.keyboard.press("Escape");
		await page.waitForTimeout(350);
		expect(await page.locator("#gx-track-task").count()).toBe(0);
		expect(await page.locator("#assign").evaluate((el: HTMLElement) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await page.waitForSelector("#gx-track-task");
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await page.locator("#gx-track-task").count()).toBe(0);
		expect(await page.locator("#other").evaluate((el: HTMLElement) => el === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
