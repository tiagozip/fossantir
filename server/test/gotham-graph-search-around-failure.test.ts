import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a failed link expansion reports failure and can be retried", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let failures = 1;
		let requests = 0;
		let release: (() => void) | undefined;
		let paged = false;
		const route = { apiName: "Route", __apiName: "Route", __primaryKey: "1", name: "A" };
		const city = { __apiName: "City", __primaryKey: "2", name: "B" };
		await page.route("http://localhost:8907/**", async (response) => {
			const path = new URL(response.request().url()).pathname;
			if (path === "/workspace/graph") return response.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/Route/1")) return response.fulfill({ json: route });
			if (path.endsWith("/outgoingLinkTypes")) return response.fulfill({ json: { data: [{ apiName: "arrivesAt", displayName: "Arrives at", objectTypeApiName: "City", cardinality: "MANY" }] } });
			if (path.includes("/links/arrivesAt")) {
				if (new URL(response.request().url()).searchParams.get("pageSize") === "50") return response.fulfill({ json: { data: [city] } });
				requests++;
				if (failures-- > 0) {
					await new Promise<void>((resolve) => { release = resolve; });
					return response.fulfill({ status: 503, json: {} });
				}
				if (requests === 3) await new Promise<void>((resolve) => { release = resolve; });
				if (paged && !new URL(response.request().url()).searchParams.has("pageToken")) return response.fulfill({ json: { data: [city], nextPageToken: "200" } });
				return response.fulfill({ json: { data: [city] } });
			}
			return response.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "Route", pk: "1" }])));
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Route:1"]').waitFor();
		const expand = async () => {
			await page.locator('[data-node="Route:1"] .gg-tile').click({ button: "right" });
			await page.getByText("Search around", { exact: true }).hover();
			const entities = page.locator(".bp6-popover-content").getByText("Entities", { exact: true });
			await entities.waitFor();
			const categories = entities.locator("xpath=ancestor::ul[1]");
			expect(await categories.getByText("All links", { exact: true }).count()).toBe(0);
			expect(await categories.getByText("Arrives at", { exact: true }).count()).toBe(0);
			await entities.hover();
			await page.getByText("All objects", { exact: true }).click();
		};
		await page.getByRole("button", { name: "History" }).click();
		await expand();
		await page.getByRole("status").filter({ hasText: "Searching around selected objects…" }).waitFor();
		expect(await page.locator('[data-node="City:2"]').count()).toBe(0);
		release?.();
		release = undefined;
		await page.getByText("Could not search around the selected objects").waitFor();
		expect(await page.getByText("Searching around selected objects…").count()).toBe(0);
		expect(await page.locator("[data-node]").count()).toBe(1);
		await expand();
		await page.locator('[data-node="City:2"]').waitFor();
		expect(requests).toBe(2);
		expect(await page.locator("[data-node]").count()).toBe(2);
		await expand();
		while (!release) await new Promise((resolve) => setTimeout(resolve, 10));
		await page.getByRole("status").filter({ hasText: "Searching around selected objects…" }).waitFor();
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		expect(await page.getByText("Searching around selected objects…").count()).toBe(0);
		release();
		await page.waitForTimeout(100);
		expect(await page.locator("[data-node]").count()).toBe(0);
		expect(await page.getByText("Searching around selected objects…").count()).toBe(0);
		paged = true;
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "Route", pk: "1" }])));
		await page.reload();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Route:1"]').waitFor();
		await expand();
		await page.locator('[data-node="City:2"]').waitFor();
		expect(requests).toBe(5);
	} finally {
		await browser.close();
	}
});
