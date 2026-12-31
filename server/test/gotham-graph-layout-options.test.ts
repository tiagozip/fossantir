import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("layout options order rows by a property, reverse them and cluster by a property", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const people: Record<string, { name: string; age: number; team: string }> = {
			"1": { name: "Ann", age: 52, team: "red" },
			"2": { name: "Bo", age: 31, team: "blue" },
			"3": { name: "Cy", age: 44, team: "red" },
			"4": { name: "Di", age: 27, team: "blue" },
		};
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "Person", displayName: "Person", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } }, age: { displayName: "Age", dataType: { type: "integer" } }, team: { displayName: "Team", dataType: { type: "string" } } } }] } });
			const match = path.match(/\/objects\/Person\/(\d)$/);
			if (match) return route.fulfill({ json: { __apiName: "Person", __primaryKey: match[1], ...people[match[1]] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify(["1", "2", "3", "4"].map((pk) => ({ type: "Person", pk })))));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Person:4"]').waitFor();
		const centers = () => page.locator("[data-node]").evaluateAll((all) => Object.fromEntries(all.map((node) => {
			const box = node.querySelector(".gg-tile")?.getBoundingClientRect();
			return [node.getAttribute("data-node"), { x: Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2), y: Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2) }];
		})));
		const order = (points: Record<string, { x: number; y: number }>) => Object.entries(points).sort((a, b) => a[1].x - b[1].x).map(([id]) => id.replace("Person:", ""));
		const layoutMenu = async (name: string) => {
			await page.getByRole("button", { name: "Layout" }).first().click();
			await page.getByRole("menuitem", { name }).click();
			await page.waitForTimeout(150);
		};
		await layoutMenu("Horizontal row");
		expect(order(await centers())).toEqual(["1", "2", "3", "4"]);
		await layoutMenu("Layout options…");
		await page.getByLabel("Order rows and columns by").selectOption("age");
		await page.getByLabel("Reverse order").check({ force: true });
		await page.locator(".bp6-dialog-footer").getByRole("button", { name: "Close" }).click();
		await page.locator(".bp6-dialog").waitFor({ state: "detached" });
		await layoutMenu("Horizontal row");
		expect(order(await centers())).toEqual(["1", "3", "2", "4"]);
		await layoutMenu("Layout options…");
		await page.getByLabel("Reverse order").uncheck({ force: true });
		await page.locator(".bp6-dialog-footer").getByRole("button", { name: "Close" }).click();
		await page.locator(".bp6-dialog").waitFor({ state: "detached" });
		await layoutMenu("Horizontal row");
		expect(order(await centers())).toEqual(["4", "2", "3", "1"]);
		await layoutMenu("Layout options…");
		await page.getByLabel("Cluster by", { exact: true }).selectOption("team");
		await page.locator(".bp6-dialog-footer").getByRole("button", { name: "Close" }).click();
		await page.locator(".bp6-dialog").waitFor({ state: "detached" });
		await layoutMenu("Cluster by Team");
		const clusters = await centers();
		const gap = (a: string, b: string) => Math.hypot(clusters[`Person:${a}`].x - clusters[`Person:${b}`].x, clusters[`Person:${a}`].y - clusters[`Person:${b}`].y);
		expect(gap("1", "3")).toBeLessThan(gap("1", "2"));
		expect(gap("2", "4")).toBeLessThan(gap("2", "1"));
		for (const [width, height] of [[400, 300], [320, 240], [320, 200], [320, 180], [1157, 180]]) {
			await page.setViewportSize({ width, height });
			await layoutMenu("Layout options…");
			const close = page.locator(".bp6-dialog-footer").getByRole("button", { name: "Close" });
			await close.waitFor();
			let box = await close.boundingBox();
			for (let tries = 0; tries < 40; tries++) {
				await page.waitForTimeout(50);
				const next = await close.boundingBox();
				const settled = !!box && !!next && Math.abs(next.y - box.y) < 0.01;
				box = next;
				if (settled) break;
			}
			if (!box) throw new Error("No close button");
			expect(box.y + box.height).toBeLessThanOrEqual(height);
			expect(box.y).toBeGreaterThanOrEqual(0);
			if (height === 180) {
				const dialog = page.locator(".gg-layout-options");
				const bounds = await dialog.boundingBox();
				if (!bounds) throw new Error("No layout options dialog");
				expect(bounds.y).toBeGreaterThanOrEqual(8);
				expect(bounds.y + bounds.height).toBeLessThanOrEqual(height - 8);
				const field = dialog.getByLabel("Cluster by", { exact: true });
				await field.scrollIntoViewIfNeeded();
				const body = dialog.locator(".bp6-dialog-body");
				expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
				expect(await field.evaluate((el) => {
					const r = el.getBoundingClientRect();
					return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
				})).toBe(true);
			}
			await close.click();
			await page.locator(".bp6-dialog").waitFor({ state: "detached" });
			await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Layout");
		}
		await page.setViewportSize({ width: 1157, height: 648 });
		await layoutMenu("Layout options…");
		await page.locator(".gg-layout-options").waitFor();
		await page.waitForTimeout(400);
		await page.keyboard.press("Escape");
		await page.locator(".bp6-dialog").waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Layout");
	} finally {
		await browser.close();
	}
});
