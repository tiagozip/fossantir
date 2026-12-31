import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("keeps the legend and classification swatches distinct in forced colors", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-detail.tsx`], target: "browser" });
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Maverick fixture bundle");
	const js = await output.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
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
		const legend = page.locator(".gx-mv-legend .gx-mv-swatch");
		await legend.first().waitFor();
		const classification = page.locator(".gx-mv-card-body .gx-mv-select");
		await classification.click();
		const options = page.getByRole("menu").locator(".gx-mv-swatch");
		await options.first().waitFor();
		const fills = (locator: typeof legend) => locator.evaluateAll((swatches) => swatches.map((swatch) => getComputedStyle(swatch).backgroundColor));
		const original = await fills(legend);
		expect(new Set(original).size).toBe(4);
		expect(await fills(options)).toEqual(original);
		const currentFill = await fills(classification.locator(".gx-mv-swatch"));
		expect(original).toContain(currentFill[0]);
		await page.emulateMedia({ forcedColors: "active" });
		expect(await fills(legend)).toEqual(original);
		expect(await fills(options)).toEqual(original);
		expect(await fills(classification.locator(".gx-mv-swatch"))).toEqual(currentFill);
		for (const swatch of [legend.first(), options.first(), classification.locator(".gx-mv-swatch")]) {
			expect(await swatch.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("solid");
		}
	} finally {
		await browser.close();
	}
});
