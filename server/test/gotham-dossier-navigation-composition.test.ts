import { expect, test } from "bun:test";
import { chromium } from "playwright";

for (const width of [1165, 320]) {
	test(`Dossier navigation leaves composing keys alone at ${width}px`, async () => {
		const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
		if (!build.success) throw new Error(build.logs.map(String).join("\n"));
		const script = await build.outputs[0].text();
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage({ viewport: { width, height: 701 } });
			await page.route("http://dossier.test/**", async (route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
				if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
				if (path === "/gotham/api/v1/dossiers/report") return route.fulfill({ json: { id: "report", title: "Report", updatedAt: "2026-01-01T00:00:00Z", objects: [], content: [{ type: "h1", spans: [{ text: "Overview" }] }, { type: "h2", spans: [{ text: "Evidence" }] }] } });
				return route.fulfill({ json: { data: [] } });
			});
			await page.goto("http://dossier.test/workspace/dossier?dossier=report");
			const toolbar = page.getByRole("toolbar", { name: "Formatting" });
			const outline = page.getByRole("navigation", { name: "Outline" });
			for (const { target, keys, destination } of [
				{ target: toolbar.getByRole("button", { name: "Bold", exact: true }), keys: ["ArrowRight", "End"], destination: toolbar.getByRole("button", { name: "Italic", exact: true }) },
				{ target: outline.getByRole("button", { name: "Overview", exact: true }), keys: ["ArrowDown", "End"], destination: outline.getByRole("button", { name: "Evidence", exact: true }) },
			]) {
				await target.focus();
				for (const key of keys) {
					for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
						const cancelled = await target.evaluate((element, values) => {
							const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...values });
							element.dispatchEvent(event);
							return event.defaultPrevented;
						}, { key, ...options });
						expect(cancelled).toBe(false);
						expect(await target.evaluate((element) => element === document.activeElement)).toBe(true);
					}
				}
				await target.press(keys[0]);
				expect(await destination.evaluate((element) => element === document.activeElement)).toBe(true);
			}
		} finally {
			await browser.close();
		}
	}, 60_000);
}
