import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a histogram bucket builds a saved list from the selected objects", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const created: unknown[] = [];
		let fail = true;
		await page.route("http://localhost:8907/**", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/v1/lists" && request.method() === "POST") {
				if (fail) {
					fail = false;
					return route.fulfill({ status: 503, json: {} });
				}
				created.push(request.postDataJSON());
				return route.fulfill({ json: { data: { id: "l1" } } });
			}
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objects/City/2")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "2", __title: "Newark" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }, { type: "City", pk: "2" }])));
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:2"]').waitFor();
		const bucket = page.locator(".gg-row").filter({ hasText: "City" });
		const openList = async () => {
			await bucket.focus();
			await page.keyboard.press("Shift+F10");
			await page.getByRole("menuitem", { name: "Build list from current selection" }).press("Enter");
			await page.getByRole("heading", { name: "New list" }).waitFor();
		};
		await openList();
		await page.keyboard.press("Escape");
		await page.getByRole("heading", { name: "New list" }).waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.matches(".gg-row"), undefined, { timeout: 3000 });
		expect(await bucket.evaluate((row) => row === document.activeElement)).toBe(true);
		await openList();
		expect(await page.getByText("2 results", { exact: true }).count()).toBe(1);
		await page.getByLabel("List name").fill("Suspect cities");
		await page.getByRole("button", { name: "Create list" }).click();
		await page.getByText("Could not save the list. Try again.", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Create list" }).click();
		await page.getByRole("heading", { name: "New list" }).waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.matches(".gg-row"), undefined, { timeout: 3000 });
		expect(await bucket.evaluate((row) => row === document.activeElement)).toBe(true);
		expect(created).toHaveLength(1);
		const body = created[0] as { title: string; members: { title: string; source: string }[] };
		expect(body.title).toBe("Suspect cities");
		expect(body.members.map((member) => `${member.title} ${member.source}`).sort()).toEqual(["Boston City/1", "Newark City/2"]);
	} finally {
		await browser.close();
	}
});
