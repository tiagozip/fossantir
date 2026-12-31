import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("legend checkboxes retain their unchecked boundary in both forced-color palettes", async () => {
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
		const row = page.locator(".gx-mv-legend-row").filter({ hasText: "Vehicle" });
		const checkbox = row.getByRole("checkbox");
		await row.click();
		const indicator = row.locator(".bp6-control-indicator");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const style = await indicator.evaluate((element) => {
				const style = getComputedStyle(element);
				const parent = element.closest(".gx-mv-legend");
				if (!parent) throw new Error("Missing legend");
				return { width: style.borderTopWidth, border: style.borderTopStyle, color: style.borderTopColor, background: getComputedStyle(parent).backgroundColor };
			});
			expect(style.width).toBe("1px");
			expect(style.border).toBe("solid");
			expect(style.color).not.toBe(style.background);
			expect(await checkbox.isChecked()).toBe(false);
			await row.click();
			expect(await checkbox.isChecked()).toBe(true);
			const checked = await indicator.evaluate((element) => ({ fill: getComputedStyle(element).backgroundColor, tick: getComputedStyle(element, "::before").backgroundColor }));
			expect(checked.tick).not.toBe(checked.fill);
			await row.click();
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect(await indicator.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe("0px");
	} finally {
		await browser.close();
	}
});
