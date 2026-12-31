const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");

(async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({
			viewport: { width: 1440, height: 1000 },
		});
		const errors = [];
		await page.route("**/*", (route) =>
			new URL(route.request().url()).hostname === "localhost"
				? route.continue()
				: route.abort(),
		);
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("console", (message) => {
			if (message.type() !== "error") return;
			if (message.text().includes("Permissions policy violation: unload"))
				return;
			errors.push(message.text());
		});
		const base = "http://localhost:5475";
		const definition = { type: "base", base: { objectTypeId: "orders" } };
		const created = await page.request.post(
			`${base}/object-set-service/api/objectSets`,
			{
				data: { objectSet: definition },
			},
		);
		assert.equal(created.ok(), true);
		const { objectSetRid } = await created.json();
		for (const endpoint of ["objectTypes", "resultTypes"]) {
			const response = await page.request.put(
				`${base}/object-set-service/api/objectSets/${endpoint}`,
				{
					data: {
						objectSet: {
							type: "filtered",
							filtered: {
								objectSet: definition,
								filter: { type: "or", or: { filters: [] } },
							},
						},
					},
				},
			);
			assert.deepEqual((await response.json()).objectTypeRids, [
				"ri.ontology.main.object-type.orders",
			]);
		}
		await page.goto(
			`${base}/workspace/insight/workbook/object-set/${objectSetRid}`,
		);
		await page.getByRole("button", { name: "Add filter", exact: true }).click();
		await page.getByText("Status", { exact: true }).last().click();
		await page.locator('input[type="text"]').nth(1).fill("shipped");
		await page.locator('input[type="text"]').nth(1).press("Enter");
		await page.mouse.click(640, 600);
		await page
			.getByRole("button", { name: "Add transform", exact: true })
			.last()
			.click();
		await page.getByText("Property chart", { exact: true }).click();
		await page.getByText("Choose property", { exact: true }).click();
		const saved = page.waitForResponse(async (response) => {
			if (!response.url().endsWith("/insight/workbook-stash/save"))
				return false;
			return JSON.stringify(response.request().postDataJSON()).includes(
				"quantity",
			);
		});
		await page.getByRole("menuitem", { name: "Quantity", exact: true }).click();
		const { locator } = await (await saved).json();
		assert.equal(typeof locator, "string");
		await page.goto(
			`${base}/workspace/insight/workbook/object-set/${objectSetRid}?workbookStashLocator=${locator}`,
		);
		await page.getByText("Visualization", { exact: true }).waitFor();
		await page.waitForFunction(
			() =>
				document.body.innerText.includes(
					"Status contains matches for shipped",
				) && document.body.innerText.includes("has any value"),
		);
		assert.equal(
			(await page.locator("body").innerText()).includes("Unknown property"),
			false,
		);
		assert.deepEqual(errors, []);
		console.log(
			`filter and Quantity histogram reopened from stash ${locator}; no new console errors`,
		);
	} finally {
		await browser.close();
	}
})().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
