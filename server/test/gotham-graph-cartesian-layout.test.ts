import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("cartesian layout places nodes by their chosen numeric x and y properties", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const stations: Record<string, { lon: number; lat: number; name: string }> = {
			"1": { lon: 0, lat: 0, name: "West" },
			"2": { lon: 10, lat: 0, name: "East" },
			"3": { lon: 5, lat: 10, name: "North" },
		};
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "Station", displayName: "Station", primaryKey: "id", titleProperty: "name", properties: { lon: { displayName: "Longitude", dataType: { type: "double" } }, lat: { displayName: "Latitude", dataType: { type: "double" } } } }] } });
			const match = path.match(/\/objects\/Station\/(\d)$/);
			if (match) return route.fulfill({ json: { __apiName: "Station", __primaryKey: match[1], ...stations[match[1]] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify(["1", "2", "3"].map((pk) => ({ type: "Station", pk })))));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Station:3"]').waitFor();
		await page.getByRole("button", { name: "Layout" }).first().click();
		expect(await page.getByRole("menuitem", { name: "Cartesian" }).getAttribute("aria-disabled")).toBe("true");
		await page.getByRole("menuitem", { name: "Layout options…" }).click();
		await page.getByLabel("Cartesian x property").selectOption("lon");
		await page.getByLabel("Cartesian y property").selectOption("lat");
		await page.locator(".bp6-dialog-footer").getByRole("button", { name: "Close" }).click();
		await page.locator(".bp6-dialog").waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Layout" }).first().click();
		await page.getByRole("menuitem", { name: "Cartesian" }).click();
		await page.waitForTimeout(150);
		const centers = await page.locator("[data-node]").evaluateAll((all) => Object.fromEntries(all.map((node) => {
			const box = node.querySelector(".gg-tile")?.getBoundingClientRect();
			return [node.getAttribute("data-node"), { x: Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2), y: Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2) }];
		})));
		expect(centers["Station:1"].x).toBeLessThan(centers["Station:3"].x);
		expect(centers["Station:3"].x).toBeLessThan(centers["Station:2"].x);
		expect(centers["Station:1"].y).toBe(centers["Station:2"].y);
		expect(centers["Station:3"].y).toBeLessThan(centers["Station:1"].y);
	} finally {
		await browser.close();
	}
});
