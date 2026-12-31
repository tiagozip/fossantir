const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
const { capToken } = require("../cap-token.cjs");

const [base, username, password] = process.argv.slice(2);
const datasetRid = "ri.foundry.main.dataset.flights";
const route = "/workspace/dataset";
const previewRoute = `/workspace/dataset/preview/${datasetRid}/master`;
const endpoint = `/contour/api/dataset-preview/v2/${datasetRid}/branches/master/async`;

const run = async () => {
	assert.ok(
		base && username && password,
		"usage: verify-dataset.cjs <base> <user> <password>",
	);
	const origin = new URL(base).origin;
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({
			viewport: { width: 1400, height: 900 },
		});
		const login = await context.request.post(`${origin}/login/password`, {
			headers: { origin },
			data: { capToken: await capToken(origin), username, password },
		});
		assert.ok(login.ok(), `login failed: ${login.status()}`);

		const page = await context.newPage();
		const [preview] = await Promise.all([
			page.waitForResponse(
				(response) => new URL(response.url()).pathname === endpoint,
			),
			page.goto(`${origin}${route}`),
		]);
		assert.equal(preview.status(), 200);
		const data = await preview.json();
		assert.equal(data.type, "success");
		const { foundryFields, rows } = data.success;
		assert.deepEqual(foundryFields.map(({ name }) => name), [
			"flight_id",
			"origin",
			"dest",
			"delay_min",
			"date",
		]);
		assert.equal(rows.length, 3);
		assert.deepEqual(rows[0].slice(0, 4), [1, "JFK", "LAX", 12]);
		const summary = `Showing all ${rows.length} rows`;
		const app = page.locator("[data-dataset-app]");
		await app.getByText(summary, { exact: true }).waitFor({ state: "visible" });
		assert.equal(new URL(page.url()).pathname, previewRoute);
		assert.equal(await page.title(), "flights");
		assert.equal(
			await page.getByText("Page not found", { exact: true }).count(),
			0,
		);
		console.log(`${route}: ${summary}, ${foundryFields.length} columns`);
	} finally {
		await browser.close();
	}
};

run().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
