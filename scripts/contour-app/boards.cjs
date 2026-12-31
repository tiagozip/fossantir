const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const boards = require("./orders-boards.json");

(async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({
			viewport: { width: 1440, height: 1000 },
		});
		const errors = [];
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("console", (message) => {
			if (
				message.type() === "error" &&
				!message.text().includes("/comments/ws/subscriptions")
			)
				errors.push(message.text());
		});
		const origin = "http://localhost:5540";
		const api = `${origin}/contour/api`;
		const analysis = await (
			await page.request.post(
				`${api}/analyses/create-analysis/v3?name=Orders%20boards&parentFolderId=ri.compass.main.folder.proj-demo`,
			)
		).json();
		const ref = await (
			await page.request.post(`${api}/refs`, {
				data: { id: "ri.foundry.main.dataset.orders", refName: "orders" },
			})
		).json();
		await page.request.post(`${api}/analyses/${analysis.rid}/metadata/refs`, {
			data: { refId: ref.id.rid },
		});
		for (const board of boards)
			await page.request.post(`${api}/refs/${ref.id.rid}/nodes`, {
				data: board,
			});
		const chartResult = () =>
			page.waitForResponse(
				async (response) =>
					response.url().includes("/streaming-results/") &&
					(await response.json()).columns?.includes("sum_[count]"),
			);
		const deliveredResponse = chartResult();
		await page.goto(
			`${origin}/workspace/contour-app/${analysis.rid}/path/${ref.id.rid}/board`,
		);
		const delivered = await (await deliveredResponse).json();
		assert.deepEqual(delivered.results, [
			[1, 2, 3, 4, 7, 8, 10, 11, 12, 13, 14, 15],
			[2, 1, 2, 1, 1, 1, 2, 1, 1, 1, 1, 1],
		]);
		await page.getByText("Sum of [count]", { exact: true }).waitFor();
		await page
			.getByText("Untitled chart board", { exact: true })
			.scrollIntoViewIfNeeded();
		await page.screenshot({ path: "/tmp/contour-boards-delivered.png" });
		await page
			.getByRole("button", { name: "Viewing mode", exact: true })
			.click();
		await page
			.getByText("Edit and make changes to this analysis.", { exact: true })
			.click();
		await page
			.locator('[class*="heading__"]')
			.filter({ hasText: "Untitled filter board" })
			.getByRole("button", { name: "Configure", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Clear filters", exact: true })
			.click();
		await page.getByPlaceholder("Add a parameter or a term").fill("shipped");
		await page.getByPlaceholder("Add a parameter or a term").press("Enter");
		const shippedResponse = chartResult();
		await page.getByRole("button", { name: "Save", exact: true }).click();
		assert.deepEqual((await (await shippedResponse).json()).results, [
			[5, 12],
			[2, 1],
		]);
		const reloadResponse = chartResult();
		await page.reload();
		assert.deepEqual((await (await reloadResponse).json()).results, [
			[5, 12],
			[2, 1],
		]);
		assert.deepEqual(errors, []);
		console.log(
			"verified delivered and shipped filter, pivot and chart results, including UI updates and reload",
			page.url(),
		);
	} finally {
		await browser.close();
	}
})();
