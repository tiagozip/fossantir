import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a timeline window selects its objects and drills down from its context menu", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const dates = { "1": "2001-04-02", "2": "2011-06-03", "3": "2021-08-04" };
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "Event", displayName: "Event", pluralDisplayName: "Events", primaryKey: "id", titleProperty: "id", properties: { seen: { displayName: "Seen", dataType: { type: "date" } } } }] } });
			const match = path.match(/\/objects\/Event\/(\d)$/);
			if (match) return route.fulfill({ json: { __apiName: "Event", __primaryKey: match[1], __title: `Event ${match[1]}`, seen: dates[match[1] as keyof typeof dates] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "Event", pk: "1" }, { type: "Event", pk: "2" }, { type: "Event", pk: "3" }])));
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Event:3"]').waitFor();
		await page.getByRole("button", { name: "Timeline", exact: true }).click();
		const chart = page.locator(".gg-chart");
		const box = await chart.boundingBox();
		if (!box) throw new Error("No chart");
		expect(await page.locator(".gg-window").count()).toBe(0);
		await page.mouse.move(box.x + 12, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 6 });
		await page.mouse.up();
		await page.locator(".gg-window").waitFor();
		const selected = await page.locator('[data-node][aria-pressed="true"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-node")).sort());
		expect(selected).toEqual(["Event:1", "Event:2"]);
		await page.locator(".gg-window").click({ button: "right", position: { x: 4, y: 30 } });
		await page.getByText("Drill down to current selection", { exact: true }).click();
		await page.locator(".gg-row-count").filter({ hasText: "2" }).first().waitFor();
		expect(await page.locator("[data-node]").count()).toBe(3);
		const remove = page.getByRole("button", { name: "Remove time window" });
		expect(await remove.evaluate((el) => {
			const box = el.getBoundingClientRect();
			return { width: box.width, height: box.height };
		})).toEqual({ width: 20, height: 20 });
		await remove.click();
		expect(await page.locator(".gg-window").count()).toBe(0);
	} finally {
		await browser.close();
	}
});

test("the timeline chart keeps room for a time window at narrow viewports while the native legend keeps its declared width", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		for (const [width, height] of [[1157, 648], [480, 520], [320, 480]]) {
			const page = await browser.newPage({ viewport: { width, height } });
			await page.route("http://localhost:8907/**", (route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
				if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "Event", displayName: "Event", pluralDisplayName: "Events", primaryKey: "id", titleProperty: "id", properties: { seen: { displayName: "Seen", dataType: { type: "date" } } } }] } });
				const match = path.match(/\/objects\/Event\/(\d)$/);
				if (match) return route.fulfill({ json: { __apiName: "Event", __primaryKey: match[1], __title: `Event ${match[1]}`, seen: `20${match[1]}1-04-02` } });
				return route.fulfill({ json: { data: [] } });
			});
			await page.goto("http://localhost:8907/workspace/graph");
			await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "Event", pk: "0" }, { type: "Event", pk: "2" }])));
			await page.addStyleTag({ content: `${core}\n${own}` });
			await page.addScriptTag({ content: js });
			await page.locator('[data-node="Event:2"]').waitFor();
			await page.getByRole("button", { name: "Timeline", exact: true }).click();
			const sizes = await page.evaluate(() => {
				const width = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().width ?? 0;
				const legend = document.querySelector(".gg-legend");
				const declared = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && rule.selectorText === ".gg-legend").map((rule) => Number.parseFloat(rule.style.width)).filter((value) => value > 0).pop() ?? 0;
				return { drawer: width(".gg-drawer"), chart: width(".gg-chart"), legend: legend?.getBoundingClientRect().width ?? 0, declared };
			});
			if (width === 1157) expect(sizes.legend).toBe(sizes.declared);
			expect(sizes.chart).toBeGreaterThanOrEqual(sizes.drawer * 0.5);
			expect(sizes.chart + sizes.legend).toBeLessThanOrEqual(sizes.drawer + 1);
			const box = await page.locator(".gg-chart").boundingBox();
			if (!box) throw new Error("No chart");
			await page.mouse.move(box.x + 1, box.y + box.height / 2);
			await page.mouse.down();
			await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 });
			await page.mouse.up();
			await page.locator(".gg-window").waitFor();
			expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(2);
			await page.close();
		}
	} finally {
		await browser.close();
	}
});
