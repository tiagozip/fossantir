const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const { capToken } = require("../cap-token.cjs");

(async () => {
	const browser = await chromium.launch();
	try {
		const baseUrl = process.env.BASE_URL ?? "http://localhost:5582";
		for (const app of ["aip-analyst", "aip-autopilot"]) {
			const page = await browser.newPage();
			await page.request.post(`${baseUrl}/login/password`, {
				data: {
					capToken: await capToken(baseUrl),
					username: process.env.ADMIN_USERNAME ?? "admin",
					password: process.env.ADMIN_PASSWORD ?? "pw_random_123",
				},
				headers: { origin: baseUrl },
			});
			const errors = [];
			const knownErrors = [];
			await page.route("**/*", (route) =>
				new URL(route.request().url()).hostname === "localhost"
					? route.continue()
					: route.abort(),
			);
			page.on("pageerror", (error) => errors.push(error.message));
			page.on("console", (message) => {
				if (message.type() !== "error") return;
				const text = message.text();
				if (text === "Failed to load resource: the server responded with a status of 404 (Not Found)") return;
				if (
					app === "aip-analyst" &&
					text === "Could not find endpoint that is expected to always exist: codeEnvironmentExecutorApi"
				) {
					knownErrors.push(text);
					return;
				}
				errors.push(text);
			});
			await page.goto(`${baseUrl}/workspace/${app}`, { timeout: 90000 });
			if (app === "aip-analyst") {
				await page.getByText("Ask me questions about your data", { exact: true }).waitFor();
				await page.getByText("Save as analysis", { exact: true }).waitFor();
				await page.getByText(/Claude|No models available/).first().waitFor();
			} else {
				await page.getByText("Start with one or more object types", { exact: true }).waitFor();
			}
			await page.waitForTimeout(2000);
			await page.screenshot({ path: `${process.env.SHOT_DIR ?? "/tmp"}/${app}.png` });
			assert.deepEqual(errors, []);
			console.log(JSON.stringify({ app, url: page.url(), errors, knownErrors }));
			await page.close();
		}
	} finally {
		await browser.close();
	}
})();
