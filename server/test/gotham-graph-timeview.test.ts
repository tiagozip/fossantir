import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { fullTimeView, panTimeView, timeViewBin, zoomTimeView } from "../../web/gotham/graph-timeview";

test("the timeline view range zooms around a focus bin and pans inside bounds", () => {
	const full = fullTimeView(21);
	expect(full).toEqual({ from: 0, to: 20 });
	const zoomed = zoomTimeView(full, 21, 10, 1.5);
	expect(zoomed.to - zoomed.from + 1).toBe(14);
	expect(zoomed.from).toBeLessThanOrEqual(10);
	expect(zoomed.to).toBeGreaterThanOrEqual(10);
	const tight = zoomTimeView({ from: 10, to: 11 }, 21, 10, 1.5);
	expect(tight).toEqual({ from: 10, to: 10 });
	expect(zoomTimeView({ from: 10, to: 10 }, 21, 10, 1.5)).toEqual({ from: 10, to: 10 });
	expect(zoomTimeView({ from: 5, to: 9 }, 21, 7, 1 / 1.5)).toEqual({ from: 4, to: 11 });
	expect(zoomTimeView({ from: 5, to: 9 }, 21, 7, 1 / 10)).toEqual({ from: 0, to: 20 });
	expect(panTimeView({ from: 5, to: 9 }, 21, 3)).toEqual({ from: 8, to: 12 });
	expect(panTimeView({ from: 5, to: 9 }, 21, -20)).toEqual({ from: 0, to: 4 });
	expect(panTimeView({ from: 16, to: 20 }, 21, 9)).toEqual({ from: 16, to: 20 });
	expect(timeViewBin({ from: 4, to: 7 }, 0)).toBe(4);
	expect(timeViewBin({ from: 4, to: 7 }, 0.99)).toBe(7);
	expect(timeViewBin({ from: 4, to: 7 }, 2)).toBe(7);
});

const root = new URL("../../", import.meta.url);

test("the timeline zooms with the wheel and its buttons and pans with a right drag", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const years = ["1", "2", "3", "4", "5"].map((pk, index) => [pk, `${2001 + index * 5}-04-02`] as const);
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "Event", displayName: "Event", pluralDisplayName: "Events", primaryKey: "id", titleProperty: "id", properties: { seen: { displayName: "Seen", dataType: { type: "date" } } } }] } });
			const match = path.match(/\/objects\/Event\/(\d)$/);
			if (match) return route.fulfill({ json: { __apiName: "Event", __primaryKey: match[1], __title: `Event ${match[1]}`, seen: years.find(([pk]) => pk === match[1])?.[1] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify(["1", "2", "3", "4", "5"].map((pk) => ({ type: "Event", pk })))));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Event:5"]').waitFor();
		await page.getByRole("button", { name: "Timeline", exact: true }).click();
		const columns = () => page.locator(".gg-col").count();
		const ticks = () => page.locator(".gg-tick").evaluateAll((all) => all.map((tick) => tick.textContent ?? "").filter(Boolean));
		expect(await columns()).toBe(21);
		const box = await page.locator(".gg-chart").boundingBox();
		if (!box) throw new Error("No chart");
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.wheel(0, -200);
		await page.waitForFunction(() => document.querySelectorAll(".gg-col").length < 21);
		const zoomed = await columns();
		expect(zoomed).toBeLessThan(21);
		const zoomedTicks = await ticks();
		expect(zoomedTicks.length).toBeGreaterThan(0);
		await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
		await page.mouse.down({ button: "right" });
		await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 5 });
		await page.mouse.up({ button: "right" });
		await page.waitForFunction((before) => {
			const labels = [...document.querySelectorAll(".gg-tick")].map((tick) => tick.textContent ?? "").filter(Boolean);
			return labels.join() !== before.join();
		}, zoomedTicks);
		expect(await columns()).toBe(zoomed);
		expect(Number((await ticks())[0])).toBeGreaterThan(Number(zoomedTicks[0]));
		await page.getByRole("button", { name: "Zoom timeline out" }).click();
		expect(await columns()).toBeGreaterThan(zoomed);
		await page.getByRole("button", { name: "Zoom timeline in" }).click();
		expect(await columns()).toBe(zoomed);
		while (await page.getByRole("button", { name: "Zoom timeline out" }).isEnabled()) await page.getByRole("button", { name: "Zoom timeline out" }).click();
		expect(await columns()).toBe(21);
		expect(await page.getByRole("button", { name: "Zoom timeline in" }).isEnabled()).toBe(true);
	} finally {
		await browser.close();
	}
});
