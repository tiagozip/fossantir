import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("filters stored object alerts and groups them by local day", async () => {
	const directory = await mkdtemp(join(tmpdir(), "inbox-history-filter-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {InboxWatch} from ${JSON.stringify(resolve(root, "web/gotham/inbox-watch.tsx"))}; const object={type:"airports",pk:"LHR"}; const events=[{key:"one",title:"Airport updated",at:"2026-03-01T12:00:00Z",object,before:{city:"Harbor east"},after:{city:"Harbor west"}},{key:"two",title:"Airport updated",at:"2026-03-01T10:00:00Z",object,before:{name:"Old terminal"},after:{name:"New terminal"}},{key:"three",title:"Airport updated",at:"2026-02-27T12:00:00Z",object,before:{city:"North"},after:{city:"South"}},{key:"other",title:"Another airport",at:"2026-03-01T12:00:00Z",object:{type:"airports",pk:"JFK"},before:{city:"Other"},after:{city:"Elsewhere"}}]; createRoot(document.getElementById("root")).render(<InboxWatch event={events[0]} events={events}/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("Watch bundle missing");
		const page = await browser.newPage({ timezoneId: "UTC", locale: "en-US" });
		await page.route("**/*", (route) => new URL(route.request().url()).pathname === "/" ? route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' }) : route.fulfill({ json: { data: [] } }));
		await page.goto("http://inbox.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/inbox.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		await page.getByRole("tab", { name: "History (3)" }).click();
		const history = page.locator(".gx-ib-watch-history");
		expect(await history.locator("article").count()).toBe(3);
		expect(await history.getByRole("heading", { name: "3/1/2026", exact: true }).count()).toBe(1);
		expect(await history.getByRole("heading", { name: "2/27/2026", exact: true }).count()).toBe(1);
		const heading = history.getByRole("heading", { name: "3/1/2026", exact: true });
		expect(await heading.evaluate((element) => getComputedStyle(element).fontSize)).toBe("12px");
		const filter = page.getByRole("textbox", { name: "Filter history" });
		expect(await history.locator(".bp6-input-group > .bp6-icon-search svg").count()).toBe(1);
		expect(Math.round((await filter.boundingBox())?.width ?? 0)).toBe(230);
		await filter.fill("harbor west");
		expect(await history.locator("article").count()).toBe(1);
		expect(await history.innerText()).toContain("Harbor west");
		expect(await history.innerText()).not.toContain("New terminal");
		await filter.fill("3/1/2026");
		expect(await history.locator("article").count()).toBe(2);
		await filter.fill("unmatched");
		expect(await history.locator("article").count()).toBe(0);
		expect(await history.innerText()).toContain("No matching alerts.");
		await filter.fill("");
		expect(await history.locator("article").count()).toBe(3);
		await page.setViewportSize({ width: 200, height: 480 });
		expect(await history.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		const filterBox = await filter.boundingBox();
		if (!filterBox) throw new Error("History filter must be visible");
		expect(filterBox.x + filterBox.width).toBeLessThanOrEqual(200);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
});
