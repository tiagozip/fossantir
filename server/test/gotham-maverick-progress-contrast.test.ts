import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("review progress remains visible in forced colors", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-detail.tsx`], target: "browser" });
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Maverick fixture bundle");
	const js = await output.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 }, forcedColors: "active" });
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
		await page.locator(".gx-mv-card-actions").getByRole("button", { name: "Confirm" }).click();
		const progress = page.locator(".gx-mv-progress-track");
		const colors = () => progress.evaluate((element) => {
			const fill = element.firstElementChild;
			if (!fill) throw new Error("Missing progress fill");
			return { track: getComputedStyle(element).backgroundColor, fill: getComputedStyle(fill).backgroundColor, width: fill.getBoundingClientRect().width };
		});
		const light = await colors();
		expect(light.width).toBeGreaterThan(0);
		expect(light.fill).not.toBe(light.track);
		await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
		const dark = await colors();
		expect(dark.width).toBeGreaterThan(0);
		expect(dark.fill).not.toBe(dark.track);
		await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });
		const normal = await colors();
		expect(normal.track).toBe("rgb(56, 62, 71)");
		expect(normal.fill).toBe("rgb(76, 144, 240)");
	} finally {
		await browser.close();
	}
});
