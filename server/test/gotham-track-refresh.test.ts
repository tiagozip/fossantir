import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const playwrightPath = new URL("../../node_modules/playwright/index.mjs", import.meta.url).pathname;

test("refresh failure remains visible next to old cards and retry recovers without losing them", async () => {
	const { chromium } = await import(playwrightPath);
	const scratch = mkdtempSync(join(tmpdir(), "track-refresh-"));
	const browser = await chromium.launch();
	try {
		const component = new URL("../../web/gotham/gaia-track-states.tsx", import.meta.url).pathname;
		await Bun.write(join(scratch, "preview.tsx"), `import {useState} from "react";import {createRoot} from "react-dom/client";import {TrackFeedNotice} from ${JSON.stringify(component)};const App=()=>{const [phase,setPhase]=useState("error");return <div><TrackFeedNotice error={phase==="done"?undefined:"Feed timed out"} loading={phase==="loading"} onRetry={()=>setPhase("loading")}/><article>Delivery van 12</article><button onClick={()=>setPhase("done")}>Finish refresh</button></div>};createRoot(document.getElementById("root")).render(<App/>);`);
		symlinkSync(new URL("../../node_modules", import.meta.url).pathname, join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
		expect(result.success).toBe(true);
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		const own = await result.outputs.find((o) => o.path.endsWith(".css"))?.text();
		const page = await browser.newPage();
		await page.route("http://localhost/preview", (route: { fulfill: (args: unknown) => unknown }) => route.fulfill({ contentType: "text/html", body: `<body class="bp6-dark"><style>${core}${own}</style><div id="root"></div><script>${js}</script></body>` }));
		await page.goto("http://localhost/preview");
		await page.getByRole("alert").waitFor();
		expect(await page.getByRole("alert").innerText()).toContain("Showing the last received positions.");
		await page.getByRole("button", { name: "Try again" }).focus();
		await page.keyboard.press("Enter");
		expect(await page.getByRole("button", { name: "Try again" }).isDisabled()).toBe(true);
		expect(await page.getByText("Delivery van 12").count()).toBe(1);
		expect(await page.getByText("Retrying updates").count()).toBe(1);
		await page.getByRole("button", { name: "Finish refresh" }).click();
		expect(await page.getByRole("alert").count()).toBe(0);
		expect(await page.getByText("Delivery van 12").count()).toBe(1);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
