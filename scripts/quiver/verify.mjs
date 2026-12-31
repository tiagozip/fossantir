import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const output =
	process.env.QUIVER_VERIFY_OUTPUT ?? "/tmp/fossantir-quiver-verification";
mkdirSync(output, { recursive: true });
const browser = await chromium.launch();
try {
	const page = await browser.newPage({
		viewport: { width: 1440, height: 1000 },
	});
	const errors = [];
	const aggregations = [];
	page.on("pageerror", (error) => errors.push(error.stack));
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	page.on("response", async (response) => {
		if (!response.url().endsWith("/object-set-service/api/aggregate")) return;
		aggregations.push({
			request: response.request().postDataJSON(),
			response: await response.json(),
		});
	});
	await page.goto("http://localhost:5580/workspace/quiver");
	await page.getByPlaceholder("Enter a name…").fill("Orders daily and status");
	await page
		.getByRole("button", { name: "Create analysis", exact: true })
		.click();
	await page.getByRole("button", { name: "Maybe later", exact: true }).click();
	await page.getByRole("button", { name: "Add objects", exact: true }).click();
	await page
		.getByPlaceholder("Search object types and objects…")
		.fill("orders");
	await page.getByText("Orders object type", { exact: true }).first().click();
	await page.keyboard.press("Escape");
	await page.getByText("Orders", { exact: true }).first().click();
	await page.getByRole("button", { name: "Visualize", exact: true }).click();
	await page
		.getByText("Bar plot by a property", { exact: true })
		.first()
		.click();
	await page.getByText("Select…", { exact: true }).click();
	await page.getByText("Status", { exact: true }).click();
	await page.getByText("24 Orders", { exact: true }).waitFor();
	console.log("status chart loaded");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await page.getByText("Orders", { exact: true }).first().click();
	await page.getByRole("button", { name: "Visualize", exact: true }).click();
	await page
		.getByText("Line plot of an object set on a categorical property", {
			exact: true,
		})
		.first()
		.click();
	await page.getByText("Select…", { exact: true }).click();
	await page.getByText("Ordered at", { exact: true }).click();
	await page.getByText("Week", { exact: true }).click();
	await page.getByText("Day", { exact: true }).click();
	await page.getByText("UTC", { exact: true }).click();
	const saved = page.waitForResponse(
		(response) =>
			response.url().includes("/analysis/v1/update/") && response.ok(),
	);
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await saved;
	const url = page.url().split("&state=")[0];
	console.log(`saved ${url}`);
	writeFileSync(
		join(output, "creation-errors.json"),
		JSON.stringify(errors, null, 2),
	);
	errors.length = 0;
	await page.goto(url);
	await page
		.getByText("Line chart of Orders by Ordered at", { exact: true })
		.first()
		.click();
	await page.getByText("24 Orders", { exact: true }).waitFor();
	await page.getByText("object count", { exact: true }).first().waitFor();
	await page.screenshot({ path: join(output, "daily.png") });
	await page
		.getByText("Bar plot of Orders by Status", { exact: true })
		.first()
		.click();
	await page.getByText("24 Orders", { exact: true }).waitFor();
	await page
		.getByText("Bar plot of Orders by Status", { exact: true })
		.nth(1)
		.waitFor();
	await page.locator("canvas.pt-chart-canvas").waitFor();
	await page.evaluate(
		() =>
			new Promise((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(resolve)),
			),
	);
	await page.screenshot({ path: join(output, "status.png") });
	const requests = aggregations.flatMap(({ request, response }) =>
		Object.entries(request.aggregation.subAggregations ?? {}).map(
			([key, definition]) => ({
				definition: definition.metrics,
				result: response.result.subAggregations[key],
			}),
		),
	);
	const daily = requests.findLast(
		(entry) =>
			entry.definition.dimension.propertyValue?.bucketing.date?.interval
				.unit === "DAY",
	);
	assert(daily);
	assert.equal(
		daily.result.buckets.reduce(
			(sum, bucket) => sum + Object.values(bucket.metrics)[0],
			0,
		),
		24,
	);
	assert.equal(
		Object.values(
			daily.result.buckets.find(
				(bucket) => Number(bucket.key) === Date.parse("2026-10-02T00:00:00Z"),
			).metrics,
		)[0],
		2,
	);
	const status = requests.findLast(
		(entry) =>
			entry.definition.dimension.propertyValue?.propertyId === "status",
	);
	assert.deepEqual(
		Object.fromEntries(
			status.result.buckets.map((bucket) => [
				bucket.key,
				Object.values(bucket.metrics)[0],
			]),
		),
		{ delivered: 15, shipped: 3, returned: 1, cancelled: 2, placed: 3 },
	);
	assert.deepEqual(errors, []);
	const report = {
		url,
		daily: daily.result,
		status: status.result,
		reopenErrors: errors,
	};
	writeFileSync(join(output, "report.json"), JSON.stringify(report, null, 2));
	console.log(
		`reopened both charts with correct counts; ${errors.length} console errors`,
	);
} finally {
	await browser.close();
}
