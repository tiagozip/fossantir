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
		const created = await (
			await context.request.post(
				`${base}/eddie/api/pipelines-v2/create-with-initial-display`,
				{
					headers: { origin: base },
					data: { createRequest: {
							name: "Autosave",
							parentFolder: "ri.compass.main.folder.proj-demo",
						} },
				},
			)
		).json();
		const rid = created.pipeline.rid;
		const sandbox = created.initialSandbox.id;
		const page = await context.newPage();
		const saves = [];
		await page.route("**/*", (route) =>
			new URL(route.request().url()).hostname === "localhost"
				? route.continue()
				: route.abort(),
		);
		page.on("response", (response) => {
			if (
				response.request().method() === "POST" &&
				response.url().includes(`/work-state/${rid}/${sandbox}`)
			)
				saves.push(response.status());
		});
		await page.goto(`${base}/workspace/builder/${rid}`);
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
		await page.getByText("orders", { exact: true }).first().waitFor();
		await page.waitForTimeout(8000);
		assert.ok(saves.length > 0, "the editor autosaved");
		assert.ok(saves.every((status) => status === 200));
		const stored = await (
			await context.request.get(`${base}/eddie/api/work-state/${rid}/${sandbox}`)
		).json();
		assert.ok(JSON.stringify(stored.workState).includes("ri.foundry.main.dataset.orders"));
		await page.goto(`${base}/workspace/builder/${rid}`);
		await page.getByText("orders", { exact: true }).first().waitFor();
		console.log("autosave: ok");
	} finally {
		await browser.close();
	}
})();
