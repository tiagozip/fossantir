import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("selected detection card remains distinguishable in forced colors", async () => {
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
		const cards = page.locator(".gx-mv-card");
		await cards.nth(1).waitFor();
		const colors = () => cards.evaluateAll((elements) => elements.map((element) => ({ selected: element.classList.contains("gx-on"), border: getComputedStyle(element).borderColor })));
		const before = await colors();
		expect(before.filter((item) => item.selected)).toHaveLength(1);
		expect(before[0].selected).toBe(true);
		expect(before[0].border).not.toBe(before[1].border);
		await cards.nth(1).locator(".gx-mv-card-head").click();
		const after = await colors();
		expect(after[1].selected).toBe(true);
		expect(after[0].border).not.toBe(after[1].border);
		await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
		const dark = await colors();
		expect(dark[1].selected).toBe(true);
		expect(dark[0].border).not.toBe(dark[1].border);
		await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });
		const normal = await colors();
		expect(normal[1].border).toBe("rgb(200, 118, 25)");
		expect(normal[0].border).toBe("rgb(56, 62, 71)");
	} finally {
		await browser.close();
	}
});
