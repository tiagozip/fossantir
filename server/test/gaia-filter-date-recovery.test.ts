import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("date filter remains visible and resettable after source dates disappear", async () => {
	const root = resolve(import.meta.dir, "../..");
	const scratch = mkdtempSync(join(tmpdir(), "gaia-filter-date-"));
	const browser = await chromium.launch();
	try {
		symlinkSync(join(root, "node_modules"), join(scratch, "node_modules"));
		await Bun.write(join(scratch, "preview.tsx"), `import {useState} from "react";import {createRoot} from "react-dom/client";import {FilterPanel} from ${JSON.stringify(join(root, "web/gotham/gaia-panels.tsx"))};const App=()=>{const [count,setCount]=useState(3);const [days,setDays]=useState();const dates=["2026-03-01","2026-03-02","2026-03-03"];const items=dates.slice(0,count).map(date=>({type:{apiName:"places",displayName:"Place",properties:{}},o:{__apiName:"places",__primaryKey:date,date}}));return <><button onClick={()=>setCount(1)}>One date</button><button onClick={()=>setCount(0)}>No dates</button><button onClick={()=>setCount(3)}>All dates</button><output aria-label="Date state">{JSON.stringify(days)??"none"}</output><FilterPanel items={items} facets={{}} onFacets={()=>{}} days={days} onDays={setDays} onClose={()=>{}}/></>};createRoot(document.getElementById("root")).render(<App/>);`);
		const build = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		expect(build.success).toBe(true);
		const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!js) throw new Error("Missing preview script");
		const css = ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css"].map((path) => readFileSync(join(root, path), "utf8")).join("\n");
		const page = await browser.newPage();
		page.setDefaultTimeout(180_000);
		page.setDefaultNavigationTimeout(180_000);
		await page.route("http://localhost/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
		});
		await page.goto("http://localhost/");
		for (const name of ["One date", "No dates"]) {
			await page.getByRole("button", { name: "All dates" }).click();
			await page.getByRole("slider", { name: "Start date 2026-03-01" }).press("ArrowRight");
			await page.getByRole("slider", { name: "End date 2026-03-03" }).press("ArrowLeft");
			expect(await page.getByLabel("Date state").innerText()).toBe('["2026-03-02","2026-03-02"]');
			await page.getByRole("button", { name }).click();
			expect(await page.getByRole("slider").count()).toBe(0);
			const reset = page.getByRole("button", { name: "Reset", exact: true });
			await reset.waitFor({ state: "visible" });
			expect(await page.getByText("2026-03-02", { exact: true }).count()).toBe(2);
			await reset.press("Enter");
			expect(await page.getByLabel("Date state").innerText()).toBe("none");
			expect(await page.getByRole("button", { name: "Close filters" }).evaluate((el) => el === document.activeElement)).toBe(true);
			expect(await reset.count()).toBe(0);
		}
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 1_700_000);
