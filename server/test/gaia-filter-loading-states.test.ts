import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("Filters distinguishes unavailable and pending layers from a successful empty map", async () => {
	const root = resolve(import.meta.dir, "../..");
	const scratch = mkdtempSync(join(tmpdir(), "gaia-filter-loading-"));
	const browser = await chromium.launch();
	try {
		symlinkSync(join(root, "node_modules"), join(scratch, "node_modules"));
		await Bun.write(join(scratch, "preview.tsx"), `import {useState} from "react";import {createRoot} from "react-dom/client";import {FilterPanel} from ${JSON.stringify(join(root, "web/gotham/gaia-panels.tsx"))};const App=()=>{const [state,setState]=useState("pending");const [facets,setFacets]=useState({});const [days,setDays]=useState(["2026-03-01","2026-03-02"]);const populated=state==="partial";const items=populated?["Oslo","London"].map(name=>({type:{apiName:"places",displayName:"Place",properties:{name:{displayName:"Name",dataType:{type:"string"}}}},o:{__apiName:"places",__primaryKey:name,name}})):[];return <><button onClick={()=>setState("error")}>Fail</button><button onClick={()=>setState("empty")}>Resolve empty</button><button onClick={()=>setState("partial")}>Partial data</button><button onClick={()=>{setFacets({name:["Oslo"]});setState("empty")}}>Restore hidden filter</button><output aria-label="Facet state">{JSON.stringify(facets)}</output><output aria-label="Date state">{JSON.stringify(days)}</output><FilterPanel items={items} facets={facets} onFacets={setFacets} days={days} onDays={setDays} onClose={()=>{}} loading={state==="pending"} unavailable={state==="error"||populated}/></>};createRoot(document.getElementById("root")).render(<App/>);`);
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
		expect(result.success).toBe(true);
		const js = await result.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!js) throw new Error("Missing preview script");
		const css = ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/gaia-filter-states.css"].map(path => readFileSync(join(root, path), "utf8")).join("\n");
		const page = await browser.newPage();
		await page.route("http://localhost/**", route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
		});
		await page.goto("http://localhost/");
		const summary = page.locator(".gx-fp-total");
		await summary.waitFor();
		expect(await summary.innerText()).toBe("Loading map layers");
		expect(await page.getByText("0 total objects", { exact: true }).count()).toBe(0);
		await page.getByRole("button", { name: "Fail", exact: true }).click();
		expect(await summary.innerText()).toBe("Map layers are unavailable");
		expect(await summary.evaluate((element) => {
			const range = document.createRange();
			range.selectNodeContents(element);
			const content = range.getBoundingClientRect();
			const bar = element.getBoundingClientRect();
			return bar.height >= 26 && content.top >= bar.top && content.bottom <= bar.bottom;
		})).toBe(true);
		await page.getByRole("button", { name: "Resolve empty", exact: true }).click();
		expect(await summary.innerText()).toBe("0 total objects");
		expect((await summary.boundingBox())?.height).toBe(26);
		await page.getByRole("button", { name: "Partial data", exact: true }).click();
		expect(await summary.innerText()).toBe("2 objects shown · Some layers are unavailable; shown data may be outdated");
		expect(await summary.evaluate((element) => {
			const range = document.createRange();
			range.selectNodeContents(element);
			const content = range.getBoundingClientRect();
			const bar = element.getBoundingClientRect();
			return content.top >= bar.top && content.bottom <= bar.bottom;
		})).toBe(true);
		expect(await page.locator(".gx-fp-row").count()).toBe(2);
		await page.getByRole("button", { name: "Restore hidden filter", exact: true }).click();
		expect(await page.locator(".gx-fp-row").count()).toBe(0);
		const clear = page.getByRole("button", { name: "Clear facet filters", exact: true });
		await clear.press("Enter");
		expect(await page.getByLabel("Facet state").innerText()).toBe("{}");
		expect(await clear.isDisabled()).toBe(true);
		expect(await page.getByLabel("Date state").innerText()).toBe('["2026-03-01","2026-03-02"]');
		expect(await page.getByRole("button", { name: "Close filters", exact: true }).evaluate(element => element === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
