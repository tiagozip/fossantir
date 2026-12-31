const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
	const browser = await chromium.launch();
	try {
		for (const path of [
			"/workspace/builder/create-pipeline",
			"/workspace/dataset/preview/ri.foundry.main.dataset.flights/master",
		]) {
			const page = await browser.newPage();
			const errors = [];
			const failed = [];
			await page.route("**/*", (route) =>
				new URL(route.request().url()).hostname === "localhost"
					? route.continue()
					: route.abort(),
			);
			page.on("pageerror", (error) => errors.push(error.message));
			page.on("console", (message) => {
				if (message.type() === "error") errors.push(message.text());
			});
			page.on("response", (response) => {
				if (response.status() >= 400) failed.push(response.url());
			});
			await page.goto(`http://localhost:5500${path}`, { waitUntil: "domcontentloaded" });
			await page.waitForTimeout(8000);
			const body = await page.locator("body").innerText();
			console.log(JSON.stringify({ path, body, errors, failed }));
			if (path.includes("builder")) {
				assert.ok(body.includes("Create new pipeline"));
				assert.deepEqual(errors, []);
				assert.deepEqual(failed, []);
			} else {
				assert.ok(body.includes("Showing all 3 rows"));
				assert.ok(body.includes("SQL console"));
				assert.ok(failed.every((url) => url.includes("/stream-catalog/")));
				assert.ok(
					errors.every(
						(error) =>
							error.includes("404 (Not Found)") ||
							error.includes("comments/ws/subscriptions"),
					),
				);
			}
			await page.close();
		}
	} finally {
		await browser.close();
	}
})().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
