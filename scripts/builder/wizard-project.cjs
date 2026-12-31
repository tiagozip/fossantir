const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { capToken } = require("../cap-token.cjs");

const base = process.env.BASE ?? "http://localhost:5173";
const username = process.env.FOSSANTIR_ADMIN_USERNAME ?? "admin";
const password = process.env.FOSSANTIR_ADMIN_PASSWORD ?? "";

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
		const page = await context.newPage();
		const errors = [];
		const posts = [];
		await page.route("**/*", (route) =>
			new URL(route.request().url()).hostname === "localhost"
				? route.continue()
				: route.abort(),
		);
		page.on("pageerror", (error) => errors.push(error.message));
		context.on("request", (request) => {
			if (request.method() === "POST") posts.push(request.url());
		});
		await page.goto(`${base}/workspace/builder`);
		await page
			.getByRole("button", { name: "New pipeline", exact: true })
			.first()
			.click();
		const [popup] = await Promise.all([
			page.waitForEvent("popup"),
			page.getByRole("button", { name: "Create project" }).click(),
		]);
		await popup.locator("#name").fill(`wizard project ${Date.now() % 100000}`);
		await popup.getByRole("button", { name: "Create project" }).last().click();
		await page.getByRole("button", { name: "Create pipeline" }).waitFor();
		assert.ok(
			posts.some((url) => url.includes("/hierarchy/v2/projects-from-template")),
		);
		await page.getByRole("button", { name: "Create pipeline" }).click();
		await page.waitForURL(/\/workspace\/builder\/ri\.eddie\.main\.pipeline\./);
		await page.waitForTimeout(5000);
		assert.ok(
			posts.some((url) => url.includes("/pipelines-v2/create-with-initial-display")),
		);
		assert.deepEqual(errors, []);
		console.log("wizard project created and pipeline opened", page.url());
	} finally {
		await browser.close();
	}
})();
