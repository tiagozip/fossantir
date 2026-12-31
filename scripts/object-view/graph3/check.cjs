const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { existsSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
(async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({
			viewport: { width: 1440, height: 1100 },
		});
		const errors = [];
		const missing = new Set();
		const requests = [];
		page.on("pageerror", (e) => errors.push(e.stack));
		page.on("console", (m) => {
			if (m.type() === "error") errors.push(m.text());
		});
		await page.route("**/*", (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== "http://localhost:5626") return route.abort();
			if (
				url.pathname.startsWith("/assets/content-addressable-storage/frontend/")
			) {
				const name = url.pathname.split("/").pop();
				if (!existsSync(join(process.cwd(), "bundles/frontend", name))) {
					missing.add(name);
					return route.fulfill({ status: 404, body: "bundle not captured" });
				}
			}
			return route.continue();
		});
		page.on("response", async (r) => {
			if (!r.url().includes("/api/")) return;
			requests.push({
				url: r.url(),
				method: r.request().method(),
				body: r.request().postData(),
				status: r.status(),
				response: await r.text().catch(() => ""),
			});
		});
		await page.goto(
			`http://localhost:5626/workspace/object-view/ri.phonograph2-objects.main.object.${process.env.OBJECT || "customers.1"}`,
		);
		await page.waitForTimeout(18000);
		const graph = await page.evaluate(() => {
			const key = Object.keys(window).find((name) =>
				name.startsWith("hubble-graph-plugin-"),
			);
			if (!key) return null;
			const state = window[key].getState();
			return {
				nodes: state.graph.nodes,
				positions: state.graph.nodePositions,
				relations: state.config.ontologyHelper.relationsMetadata,
			};
		});
		if (process.env.VERIFY) {
			assert.deepEqual(errors, []);
			assert.deepEqual([...missing], []);
			const expected =
				(process.env.OBJECT || "customers.1") === "customers.1"
					? ["customers.1", "orders.1", "orders.6", "events.1", "events.2"]
					: ["orders.20", "customers.7", "products.3"];
			assert.deepEqual(
				graph.nodes.slice().sort(),
				expected.map((id) => `ri.phonograph2-objects.main.object.${id}`).sort(),
			);
			assert.equal(Object.keys(graph.positions).length, expected.length);
		}
		const result = {
			graph,
			text: await page.locator("body").innerText(),
			errors,
			missing: [...missing],
			requests,
		};
		writeFileSync(
			`/tmp/graph3-${process.env.RUN || "check"}.json`,
			JSON.stringify(result, null, 2),
		);
		await page.screenshot({
			path: `/tmp/graph3-${process.env.RUN || "check"}.png`,
			fullPage: true,
		});
		console.log(
			JSON.stringify(
				{ ...result, requests: requests.map((r) => r.url) },
				null,
				2,
			),
		);
	} finally {
		await browser.close();
	}
})();
