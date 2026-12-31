import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("the Layout menu arranges the canvas as a hierarchy, a row, radially and in clusters", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }, { apiName: "Country", displayName: "Country", primaryKey: "id", properties: {} }] } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: path.includes("/Country/") ? [] : [{ apiName: "in", displayName: "In", objectTypeApiName: "Country", cardinality: "ONE" }] } });
			const linked = path.match(/\/objects\/City\/(\d)\/links\/in$/);
			if (linked) return route.fulfill({ json: { data: [{ __apiName: "Country", __primaryKey: "9", __title: "Zed" }] } });
			const match = path.match(/\/objects\/(City|Country)\/(\w+)$/);
			if (match) return route.fulfill({ json: { __apiName: match[1], __primaryKey: match[2], __title: match[1] === "Country" ? "Zed" : ["", "Cara", "Abel", "Bram"][Number(match[2])] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }, { type: "City", pk: "2" }, { type: "City", pk: "3" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:3"]').waitFor();
		for (const pk of ["1", "2", "3"]) {
			await page.locator(`[data-node="City:${pk}"] .gg-tile`).click({ button: "right" });
			await page.getByRole("menuitem", { name: "Search around" }).hover();
			await page.getByRole("menuitem", { name: "Entities" }).hover();
			await page.getByRole("menuitem", { name: "All objects" }).click();
		}
		await page.locator('[data-node="Country:9"]').waitFor();
		const centers = () => page.locator("[data-node]").evaluateAll((all) => Object.fromEntries(all.map((node) => {
			const box = node.querySelector(".gg-tile")?.getBoundingClientRect();
			return [node.getAttribute("data-node"), { x: Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2), y: Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2) }];
		})));
	const apply = async (name: string) => {
			await page.getByRole("button", { name: "Layout" }).first().click();
			await page.getByRole("menuitem", { name }).click();
			await page.waitForTimeout(150);
			return centers();
		};
		const clearSelection = async () => {
			const canvas = await page.locator(".gg-canvas").boundingBox();
			if (!canvas) throw new Error("No canvas");
			await page.mouse.click(canvas.x + canvas.width - 60, canvas.y + canvas.height - 150);
			expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(0);
		};
		await clearSelection();
		const row = await apply("Horizontal row");
		expect(new Set(Object.values(row).map((point) => point.y)).size).toBe(1);
		expect(Object.entries(row).sort((a, b) => a[1].x - b[1].x).map(([id]) => id)).toEqual(["City:2", "City:3", "City:1", "Country:9"]);
		await clearSelection();
		const tree = await apply("Hierarchy, top to bottom");
		expect(tree["Country:9"].y).not.toBe(tree["City:1"].y);
		expect(new Set([tree["City:1"].y, tree["City:2"].y, tree["City:3"].y]).size).toBe(1);
		await clearSelection();
		await page.locator('[data-node="City:3"]').click();
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(1);
		const rooted = await apply("Hierarchy, top to bottom");
		expect(rooted["City:3"].y).toBeLessThan(rooted["Country:9"].y);
		expect(rooted["Country:9"].y).toBeLessThan(rooted["City:1"].y);
		await clearSelection();
		const across = await apply("Hierarchy, left to right");
		expect(new Set([across["City:1"].x, across["City:2"].x, across["City:3"].x]).size).toBe(1);
		expect(across["Country:9"].x).not.toBe(across["City:1"].x);
		const clusters = await apply("Cluster by type");
		const cityGap = Math.hypot(clusters["City:1"].x - clusters["City:2"].x, clusters["City:1"].y - clusters["City:2"].y);
		const typeGap = Math.hypot(clusters["City:1"].x - clusters["Country:9"].x, clusters["City:1"].y - clusters["Country:9"].y);
		expect(typeGap).toBeGreaterThan(cityGap);
		await clearSelection();
		await page.locator('[data-node="City:2"]').click();
		const radial = await apply("Radial");
		const origin = radial["City:2"];
		const radii = ["City:1", "City:3", "Country:9"].map((id) => Math.round(Math.hypot(radial[id].x - origin.x, radial[id].y - origin.y)));
		expect(Math.max(...radii) - Math.min(...radii)).toBeLessThanOrEqual(2);
	} finally {
		await browser.close();
	}
});
