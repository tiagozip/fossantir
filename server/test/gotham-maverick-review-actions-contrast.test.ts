import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("filled review actions retain their boundaries in both forced-color palettes", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-detail.tsx`], target: "browser" });
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Maverick fixture bundle");
	const js = await output.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 }, forcedColors: "active", colorScheme: "light" });
		await page.route("http://maverick.test/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path.endsWith("/objects/stores")) return route.fulfill({ json: { data: [{ __apiName: "stores", __primaryKey: "14", __title: "Coastal station", lat: 43, lon: -70 }] } });
			if (path.includes("/api/")) return route.fulfill({ json: { data: [] } });
			return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><link rel="stylesheet" href="/app.css"><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>' });
		});
		await page.route("https://**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
		await page.goto("http://maverick.test/workspace/maverick");
		const buttons = page.locator(".gx-mv-card-actions > .bp6-button, .gx-mv-transport > .bp6-button:not(.bp6-minimal)");
		await buttons.first().waitFor();
		expect(await buttons.count()).toBe(4);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const paint = await buttons.evaluateAll((elements) => elements.map((element) => {
				const style = getComputedStyle(element);
				return { border: style.borderTopWidth, borderStyle: style.borderTopStyle, borderColor: style.borderTopColor, background: style.backgroundColor };
			}));
			for (const item of paint) {
				expect(item.border).toBe("1px");
				expect(item.borderStyle).toBe("solid");
				expect(item.borderColor).not.toBe(item.background);
			}
			for (const button of await buttons.all()) {
				await button.focus();
				const focus = await button.evaluate((element) => {
					const style = getComputedStyle(element);
					return { focused: element === document.activeElement, width: style.outlineWidth, style: style.outlineStyle };
				});
				expect(focus.focused).toBe(true);
				expect(focus.width).not.toBe("0px");
				expect(focus.style).not.toBe("none");
			}
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect(await buttons.evaluateAll((elements) => elements.map((element) => getComputedStyle(element).borderTopWidth))).toEqual(["0px", "0px", "0px", "0px"]);
	} finally {
		await browser.close();
	}
});
