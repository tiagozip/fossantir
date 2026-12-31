import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { fitPoints } from "../../web/gotham/graph-viewport";
import { zoomCamera } from "../../web/gotham/graph-zoom";

const root = new URL("../../", import.meta.url);

test("fits only the supplied visible points and centers a single point", () => {
	expect(fitPoints([], 800, 600)).toEqual({ x: 0, y: 0, k: 1 });
	expect(fitPoints([{ x: 100, y: -50 }], 800, 600)).toEqual({ x: -150, y: 75, k: 1.5 });
	const visibleOnly = fitPoints([{ x: -50, y: 0 }, { x: 50, y: 0 }], 800, 600);
	const includingHidden = fitPoints([{ x: -50, y: 0 }, { x: 50, y: 0 }, { x: 5000, y: 0 }], 800, 600);
	expect(visibleOnly).toEqual({ x: -0, y: -0, k: 1.5 });
	expect(includingHidden.k).toBe(0.2);
});

test("zoom clamping changes translation only by the actual scale ratio", () => {
	const max = { x: 80, y: -40, k: 3 };
	const min = { x: 80, y: -40, k: 0.2 };
	expect(zoomCamera(max, 1.2)).toBe(max);
	expect(zoomCamera(min, 1 / 1.2)).toBe(min);
	const clamped = zoomCamera({ x: 90, y: 30, k: 2.7 }, 1.2);
	expect(clamped.k).toBe(3);
	expect(clamped.x).toBeCloseTo(100);
	expect(clamped.y).toBeCloseTo(100 / 3);
});

test("fit to screen ignores hidden object-type layers in the canvas", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const graph = { id: "fit-1", title: "Spread", nodes: [{ type: "City", pk: "1", x: 0, y: 0 }, { type: "Country", pk: "2", x: 4000, y: 0 }] };
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/graphs/fit-1")) return route.fulfill({ json: graph });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objects/Country/2")) return route.fulfill({ json: { __apiName: "Country", __primaryKey: "2", __title: "Far away" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph?graph=fit-1");
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Country:2"]').waitFor();
		await page.getByRole("button", { name: "Fit to screen", exact: true }).click();
		const transform = () => page.locator("svg.gg-canvas > g").getAttribute("transform");
		expect(await transform()).toContain("scale(0.2)");
		const minimum = await transform();
		await page.getByRole("button", { name: "Zoom out", exact: true }).click();
		expect(await transform()).toBe(minimum);
		await page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Layers" }).click();
		await page.locator("aside.gg-panel").getByText("Country", { exact: true }).click();
		await page.locator('[data-node="Country:2"]').waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Fit to screen", exact: true }).click();
		expect(await transform()).toContain("scale(1.5)");
	} finally {
		await browser.close();
	}
});
