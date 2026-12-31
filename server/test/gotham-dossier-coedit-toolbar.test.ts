import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("toolbar formatting applies to the selected paragraph after a remote refresh", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const block = (text: string) => ({ type: "p", spans: [{ text }] });
	let report = { id: "host", title: "Report", updatedAt: "2026-01-01T00:00:00Z", content: [block("Local draft review"), block("Old footer")], objects: [] };
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://dossier.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: await build.outputs[0].text() });
			if (path === "/gotham/api/v1/dossiers/host") {
				if (route.request().method() === "PUT") report = { ...report, ...route.request().postDataJSON(), updatedAt: "2026-01-03T00:00:00Z" };
				return route.fulfill({ json: report });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://dossier.test/workspace/dossier?dossier=host", { waitUntil: "domcontentloaded" });
		const editor = page.getByLabel("Dossier text");
		await editor.getByText("Local draft review").waitFor();
		await editor.focus();
		await editor.locator("p").first().evaluate((p) => {
			const text = p.firstChild;
			if (!text) throw new Error("Missing paragraph text");
			getSelection()?.setBaseAndExtent(text, 6, text, 11);
		});
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Home");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowRight");
		const style = page.getByLabel("Text style");
		expect(await style.evaluate((element) => element === document.activeElement)).toBe(true);
		report = { ...report, updatedAt: "2026-01-02T00:00:00Z", content: [block("Introduction"), block("Local draft review"), block("Remote footer")] };
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await editor.getByText("Remote footer").waitFor();
		await page.keyboard.press("ArrowDown");
		await page.getByText("Saved", { exact: true }).waitFor();
		expect(report.content).toEqual([block("Introduction"), { type: "h1", spans: [{ text: "Local draft review" }] }, block("Remote footer")]);
	} finally {
		await browser.close();
	}
}, 60_000);
