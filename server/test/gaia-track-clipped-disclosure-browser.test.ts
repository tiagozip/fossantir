import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { chromium } from "playwright";

test("a clipped track name and type can be revealed from the keyboard", async () => {
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gaia-track-clipped-name.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	const js = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!js || !build.success) throw new Error(build.logs.join("\n"));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.setContent('<body class="bp6-dark"><div id="root"></div></body>');
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		for (const css of build.outputs.filter((output) => output.path.endsWith(".css"))) await page.addStyleTag({ content: await css.text() });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../web/gotham/gotham.css") });
		await page.evaluate(() => document.documentElement.classList.add("bp6-dark"));
		await page.addScriptTag({ content: await js.text() });
		const name = page.locator(".gx-track-card h3");
		const type = page.locator(".gx-track-card-type");
		await name.waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-track-card h3")?.getAttribute("tabindex") === "0");
		expect(await type.getAttribute("tabindex")).toBe("0");
		expect(await page.getByRole("article").getAttribute("aria-labelledby")).toBe(await name.getAttribute("id"));
		expect(await name.textContent()).toContain("terminal");

		const search = page.getByRole("textbox", { name: "Search tracks" });
		await search.focus();
		const reached: string[] = [];
		for (let i = 0; i < 6; i++) {
			await page.keyboard.press("Tab");
			const label = await page.evaluate(() => {
				const active = document.activeElement;
				return active?.tagName === "H3" ? "name" : active?.classList.contains("gx-track-card-type") ? "type" : "";
			});
			if (label) reached.push(label);
		}
		expect(reached).toEqual(["name", "type"]);

		await name.focus();
		const tip = page.locator(".bp6-tooltip:visible");
		await tip.waitFor();
		expect(await tip.textContent()).toContain("Harbor shuttle 4 long route name");
		await page.keyboard.press("Escape");
		await tip.waitFor({ state: "detached" });
		expect(await page.getByRole("complementary", { name: "Live tracks" }).count()).toBe(1);
		expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H3");

		await type.focus();
		await tip.waitFor();
		expect(await tip.textContent()).toContain("operations unit");
		const box = await tip.boundingBox();
		expect(box && box.x >= 0 && box.x + box.width <= 900).toBe(true);
		await page.keyboard.press("Escape");
		await tip.waitFor({ state: "detached" });

		await page.evaluate(() => { const panel = document.querySelector<HTMLElement>(".gx-track-panel"); if (panel) panel.style.width = "1200px"; });
				await page.waitForFunction(() => document.querySelector(".gx-track-card h3")?.getAttribute("tabindex") === "-1", undefined, { timeout: 5000 });
		expect(await type.getAttribute("tabindex")).toBe("-1");
		expect(await name.getAttribute("title")).toContain("terminal");
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);
