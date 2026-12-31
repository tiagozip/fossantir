import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { chromium } from "playwright";

test("track search finds a feed feature by identifier and property label", async () => {
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gaia-track-list.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	const js = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!js || !build.success) throw new Error(build.logs.join("\n"));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.setContent('<body class="bp6-dark"><div id="root"></div></body>');
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		for (const css of build.outputs.filter((output) => output.path.endsWith(".css"))) await page.addStyleTag({ content: await css.text() });
		await page.addScriptTag({ content: await js.text() });
		const search = page.getByRole("textbox", { name: "Search tracks" });
		for (const query of ["harbor-vehicle-unique", "service district"]) {
			await search.fill(query);
			await page.getByRole("heading", { name: "Harbor shuttle 4" }).waitFor();
			expect(await page.locator(".gx-track-card").count()).toBe(1);
		}
		await search.fill("unknown-property-label");
		await page.getByText("No matching tracks").waitFor();
		expect(await page.locator(".gx-track-card").count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);
