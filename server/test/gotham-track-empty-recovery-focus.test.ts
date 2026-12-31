import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("automatic recovery of an empty feed restores focus to Search tracks", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-empty-focus-"));
	try {
		const component = resolve(import.meta.dir, "../../web/gotham/gaia-panels.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {useState} from "react";
import {createRoot} from "react-dom/client";
import {TracksPanel} from ${JSON.stringify(component)};
const App=()=>{const [phase,setPhase]=useState("failed");window.completePoll=()=>setPhase("recovered");return <><button onClick={()=>setPhase("retrying")}>Poll</button><TracksPanel tracks={[]} error={phase==="recovered"?undefined:"Feed unavailable"} loading={phase==="retrying"} onRetry={()=>{}} onClose={()=>{}} onLayers={()=>{}} onFollow={()=>{}} onCenter={()=>{}}/></>;};
window.fetch=async()=>Response.json({trackIds:[]});
createRoot(document.getElementById("root")).render(<App/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const build = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!build.success || !script) throw new Error(build.logs.join("\n"));
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.setContent('<div id="root"></div>');
			await page.addScriptTag({ content: script });
			await page.getByRole("button", { name: "Try again" }).focus();
			await page.getByRole("button", { name: "Poll", exact: true }).evaluate((button: HTMLButtonElement) => button.click());
			await page.getByText("Retrying updates").waitFor();
			await page.evaluate("window.completePoll()");
			await page.getByText("No tracks to show").waitFor();
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Search tracks");
		} finally {
			await browser.close();
		}
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
