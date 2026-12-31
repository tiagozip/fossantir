import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { selectBucket } from "../../web/gotham/graph-bucket-selection";

const root = new URL("../../", import.meta.url);

test("additive buckets include missing members and toggle off fully selected members", () => {
	const current = new Set(["a", "b"]);
	expect([...selectBucket(current, ["b", "c"], true)]).toEqual(["a", "b", "c"]);
	expect([...selectBucket(current, ["a", "b"], true)]).toEqual([]);
	expect([...selectBucket(current, ["c"], false)]).toEqual(["c"]);
	expect([...current]).toEqual(["a", "b"]);
});

test("histogram opens from its documented shortcut and combines type and property buckets", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(bundle.success).toBe(true);
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing app bundle");
	const styles = await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const objects = [{ __apiName: "City", __primaryKey: "1", __title: "Boston", region: "East" }, { __apiName: "Country", __primaryKey: "2", __title: "Canada", region: "North" }];
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			const object = objects.find((obj) => path.endsWith(`/objects/${obj.__apiName}/${obj.__primaryKey}`));
			if (object) return route.fulfill({ json: object });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate((refs) => localStorage.setItem("gotham.workspace", JSON.stringify(refs)), objects.map((obj) => ({ type: obj.__apiName, pk: obj.__primaryKey })));
		await page.addStyleTag({ content: styles.join("\n") });
		await page.addScriptTag({ content: js });
		await page.locator("[data-node]").nth(1).waitFor();
		const panel = page.locator("aside.gg-panel");
		await panel.getByRole("button", { name: "Close helper", exact: true }).click();
		expect(await panel.count()).toBe(0);
		await page.keyboard.press("Control+Shift+h");
		await panel.waitFor();
		await panel.locator(".gg-row").filter({ has: page.getByText("City", { exact: true }) }).click();
		expect(await page.locator(".gg-node.gg-selected").count()).toBe(1);
		await panel.locator(".gg-row").filter({ has: page.getByText("Country", { exact: true }) }).click({ modifiers: ["Control"] });
		expect(await page.locator(".gg-node.gg-selected").count()).toBe(2);
		await panel.locator(".gg-row").filter({ has: page.getByText("East", { exact: true }) }).click({ modifiers: ["Control"] });
		expect(await page.locator(".gg-node.gg-selected").count()).toBe(1);
		expect(await page.locator('[data-node="Country:2"]').getAttribute("class")).toContain("gg-selected");
		await panel.locator(".gg-row").filter({ has: page.getByText("East", { exact: true }) }).click();
		expect(await page.locator(".gg-node.gg-selected").count()).toBe(1);
		expect(await page.locator('[data-node="City:1"]').getAttribute("class")).toContain("gg-selected");
		await panel.getByRole("button", { name: "Drill down into selection" }).click();
		expect(await page.locator("[data-node]").count()).toBe(2);
		expect(await panel.locator(".gg-row").filter({ has: page.getByText("East", { exact: true }) }).count()).toBe(1);
		expect(await panel.locator(".gg-row").filter({ has: page.getByText("North", { exact: true }) }).count()).toBe(0);
		expect(await panel.locator(".gg-row").filter({ has: page.getByText("Country", { exact: true }) }).count()).toBe(0);
		await page.setViewportSize({ width: 320, height: 120 });
		const clear = panel.getByRole("button", { name: "Clear selection" });
		await clear.scrollIntoViewIfNeeded();
		expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
		await clear.click();
		expect(await page.locator(".gg-node.gg-selected").count()).toBe(0);
		await page.setViewportSize({ width: 1143, height: 691 });
		await panel.getByRole("button", { name: "Reset histogram" }).click();
		expect(await panel.locator(".gg-row").filter({ has: page.getByText("North", { exact: true }) }).count()).toBe(1);
		expect(await panel.locator(".gg-row").filter({ has: page.getByText("Country", { exact: true }) }).count()).toBe(1);
		await panel.locator(".gg-row").filter({ has: page.getByText("East", { exact: true }) }).click({ button: "right" });
		const histogramMenu = page.getByText("Drill down to current selection", { exact: true });
		await histogramMenu.click();
		expect(await page.locator("[data-node]").count()).toBe(2);
		expect(await panel.locator(".gg-row").filter({ has: page.getByText("North", { exact: true }) }).count()).toBe(0);
		await panel.getByRole("button", { name: "Reset histogram" }).click();
		await panel.locator(".gg-row").filter({ has: page.getByText("North", { exact: true }) }).click({ button: "right" });
		await page.getByText("Remove other objects from graph", { exact: true }).click();
		expect(await page.locator("[data-node]").count()).toBe(1);
		expect(await page.locator('[data-node="Country:2"]').count()).toBe(1);
	} finally {
		await browser.close();
	}
});
