import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("several timeline windows apply together and each removes on its own", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const dates: Record<string, string> = { "1": "2001-04-02", "2": "2008-06-03", "3": "2014-08-04", "4": "2021-08-04" };
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "Event", displayName: "Event", pluralDisplayName: "Events", primaryKey: "id", titleProperty: "id", properties: { seen: { displayName: "Seen", dataType: { type: "date" } } } }] } });
			const match = path.match(/\/objects\/Event\/(\d)$/);
			if (match) return route.fulfill({ json: { __apiName: "Event", __primaryKey: match[1], __title: `Event ${match[1]}`, seen: dates[match[1]] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify(["1", "2", "3", "4"].map((pk) => ({ type: "Event", pk })))));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Event:4"]').waitFor();
		await page.getByRole("button", { name: "Timeline", exact: true }).click();
		const bins = 21;
		const drag = async (from: number, to: number) => {
			const box = await page.locator(".gg-chart").boundingBox();
			if (!box) throw new Error("No chart");
			const at = (bin: number) => box.x + 8 + ((box.width - 16) * (bin + 0.5)) / bins;
			await page.mouse.move(at(from), box.y + box.height / 2);
			await page.mouse.down();
			await page.mouse.move(at(to), box.y + box.height / 2, { steps: 4 });
			await page.mouse.up();
		};
		const selected = () => page.locator('[data-node][aria-pressed="true"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-node")).sort());
		await drag(0, 1);
		expect(await page.locator(".gg-window").count()).toBe(1);
		expect(await selected()).toEqual(["Event:1"]);
		await drag(13, 14);
		expect(await page.locator(".gg-window").count()).toBe(2);
		expect(await selected()).toEqual(["Event:1", "Event:3"]);
		await page.locator(".gg-window").nth(1).click({ button: "right", position: { x: 4, y: 30 } });
		await page.getByText("Drill down to current selection", { exact: true }).click();
		await page.getByRole("button", { name: "Reset histogram" }).waitFor();
		expect(await page.locator(".gg-row-count").first().textContent()).toBe("2/2");
		await page.getByRole("button", { name: "Remove time window" }).first().click();
		expect(await page.locator(".gg-window").count()).toBe(1);
		expect(await page.locator(".gg-window").getAttribute("aria-label")).toBe("Time window 2014 to 2015");
		expect(await page.locator("[data-node]").count()).toBe(4);

		await drag(0, 1);
		expect(await page.locator(".gg-window").count()).toBe(2);
		const labelOfFocus = () => page.evaluate(() => document.activeElement?.closest(".gg-window")?.getAttribute("aria-label") ?? document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName);
		const firstRemove = page.getByRole("button", { name: "Remove time window" }).first();
		await firstRemove.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gg-window").length === 1);
		await page.waitForFunction(() => !!document.activeElement?.closest(".gg-window"));
		expect(await labelOfFocus()).toBe(await page.locator(".gg-window").getAttribute("aria-label"));

		await page.getByRole("button", { name: "Remove time window" }).focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gg-window").length === 0);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Zoom timeline in");
	} finally {
		await browser.close();
	}
});
