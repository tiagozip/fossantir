import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("layout drop restores focus on escape and exposes menu semantics", async () => {
	const bundle = await Bun.build({
		entrypoints: [new URL("web/gotham/main.tsx", root).pathname],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	expect(bundle.success).toBe(true);
	const js = await bundle.outputs.find((o) => o.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Graph bundle was not emitted");
	const styles = await Promise.all([
		"node_modules/@blueprintjs/core/lib/css/blueprint.css",
		"web/gotham/gotham.css",
		"web/gotham/graph.css",
	].map((path) => Bun.file(new URL(path, root)).text()));
	const regular = Buffer.from(
		await Bun.file(new URL("bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2", root)).arrayBuffer(),
	).toString("base64");
	const semibold = Buffer.from(
		await Bun.file(new URL("bundles/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2", root)).arrayBuffer(),
	).toString("base64");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		const obj = { __apiName: "sites", __primaryKey: "1", __title: "Coastal site" };
		await page.route("http://localhost/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/sites/1")) return route.fulfill({ json: obj });
			if (path.endsWith("/graphs")) return route.fulfill({ json: { data: [] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "sites", pk: "1" }])));
		await page.addStyleTag({
			content: `${styles.join("\n")}\n@font-face{font-family:source-sans-pro;font-weight:400;src:url(data:font/woff2;base64,${regular}) format('woff2')}@font-face{font-family:source-sans-pro;font-weight:600;src:url(data:font/woff2;base64,${semibold}) format('woff2')}`,
		});
		await page.evaluate(() => document.fonts.ready);
		await page.addScriptTag({ content: js });
		const trigger = page.getByRole("button", { name: "Layout" });
		await trigger.waitFor();
		expect(await trigger.getAttribute("aria-haspopup")).toBe("menu");
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		await trigger.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Force" }).waitFor();
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		await page.waitForFunction(() => !!document.activeElement?.closest(".bp6-overlay"));
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Force" }).waitFor({ state: "hidden" });
		await page.waitForFunction(() => {
			const active = document.activeElement;
			return !!active && active instanceof HTMLElement && active.getAttribute("aria-label") === "Layout";
		});
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		await page.keyboard.press("Space");
		await page.getByRole("menuitem", { name: "Grid" }).waitFor();
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		await page.getByRole("menuitem", { name: "Grid" }).click();
		await page.getByRole("menuitem", { name: "Grid" }).waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Layout");
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		await trigger.click();
		await page.getByRole("menuitem", { name: "Force" }).waitFor();
		const outside = page.getByRole("button", { name: "Fit to screen" });
		await outside.click();
		await page.getByRole("menuitem", { name: "Force" }).waitFor({ state: "hidden" });
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");

		const toolbar = page.getByRole("button", { name: "Collapse toolbar" });
		const expand = page.getByRole("button", { name: "Expand toolbar" });
		await toolbar.focus();
		await page.keyboard.press("Enter");
		expect(await expand.evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Space");
		expect(await toolbar.evaluate((el) => el === document.activeElement)).toBe(true);

		const finder = page.getByRole("button", { name: "Collapse search" });
		const openFinder = page.getByRole("button", { name: "Add objects", exact: true });
		await finder.focus();
		await page.keyboard.press("Enter");
		expect(await openFinder.evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Space");
		const query = page.getByRole("textbox", { name: "Find objects to add" });
		expect(await query.evaluate((el) => el === document.activeElement)).toBe(true);

		const nodeColor = page.getByRole("button", { name: "Node color" });
		await nodeColor.click();
		expect(await nodeColor.getAttribute("aria-expanded")).toBe("true");
		await page.getByRole("button", { name: "#2D72D2" }).click();
		await page.getByRole("button", { name: "#2D72D2" }).waitFor({ state: "hidden" });
		expect(await nodeColor.getAttribute("aria-expanded")).toBe("false");
	} finally {
		await browser.close();
	}
});
