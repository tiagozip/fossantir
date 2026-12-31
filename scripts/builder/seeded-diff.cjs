const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { capToken } = require("../cap-token.cjs");

const base = process.env.BASE ?? "http://localhost:5173";
const username = process.env.FOSSANTIR_ADMIN_USERNAME ?? "admin";
const password = process.env.FOSSANTIR_ADMIN_PASSWORD ?? "";
const dataset = "ri.foundry.main.dataset.orders";

(async () => {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({
			viewport: { width: 1600, height: 1000 },
		});
		const login = await context.request.post(`${base}/login/password`, {
			headers: { origin: base },
			data: { capToken: await capToken(base), username, password },
		});
		assert.equal(login.status(), 200);
		const created = await (
			await context.request.post(
				`${base}/eddie/api/pipelines-v2/create-with-initial-display`,
				{
					headers: { origin: base },
					data: {
						createRequest: { name: "Seeded diff" },
						initialDisplay: {
							message: "seed",
							initialDisplay: {
								datasets: [
									{
										rid: dataset,
										position: { xPosition: -300, yPosition: 0 },
										colors: {},
										readMode: { snapshot: {}, type: "snapshot" },
									},
								],
								mediaSets: [],
								transforms: [],
								targets: [],
								groups: [],
								clusters: [],
								colorPalettes: [],
								colorDisplayNodes: [],
								sources: [],
								displayFolders: [],
								charts: [],
								textNodes: [],
							},
						},
					},
				},
			)
		).json();
		const page = await context.newPage();
		const errors = [];
		const diffs = [];
		await page.route("**/*", (route) =>
			new URL(route.request().url()).hostname === "localhost"
				? route.continue()
				: route.abort(),
		);
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("response", async (response) => {
			if (!response.url().includes("/diff-tests/")) return;
			diffs.push({
				status: response.status(),
				body: await response.json().catch(() => null),
			});
		});
		await page.goto(`${base}/workspace/builder/${created.pipeline.rid}`);
		await page.getByText("orders", { exact: true }).first().waitFor();
		await page.getByRole("button", { name: "View changes" }).first().click();
		await page.getByText("Current draft").first().waitFor();
		await page.waitForTimeout(2000);
		assert.equal(await page.getByText("Dataset inputs").count(), 0);
		assert.deepEqual(diffs, []);
		const empty = await (
			await context.request.post(
				`${base}/eddie/api/pipelines-v2/create-with-initial-display`,
				{
					headers: { origin: base },
					data: { createRequest: {
							name: "Draft diff",
							parentFolder: "ri.compass.main.folder.proj-demo",
						} },
				},
			)
		).json();
		await page.goto(`${base}/workspace/builder/${empty.pipeline.rid}`);
		await page.waitForTimeout(6000);
		await page.getByText("Add Foundry data").first().click();
		await page.waitForTimeout(2000);
		await page.getByText("Samples", { exact: true }).first().click();
		await page.waitForTimeout(1500);
		await page.getByText("orders", { exact: true }).first().click();
		await page.waitForTimeout(1000);
		await page.getByText("Add to selection").first().click();
		await page.waitForTimeout(800);
		await page.getByRole("button", { name: /Add data/ }).last().click();
		await page.waitForTimeout(3000);
		await page.getByRole("button", { name: "View changes" }).first().click();
		await page.getByText("Dataset inputs").first().waitFor();
		assert.ok(diffs.length > 0);
		assert.ok(diffs.every((diff) => diff.status === 200));
		assert.deepEqual(diffs.at(-1).body.displayDiff.modified.datasetInputChanges, [
			dataset,
		]);
		assert.deepEqual(errors, []);
		console.log("ok", created.pipeline.rid, empty.pipeline.rid);
	} finally {
		await browser.close();
	}
})();
