const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { capToken } = require("../cap-token.cjs");

const base = process.env.BASE ?? "http://localhost:5173";
const username = process.env.FOSSANTIR_ADMIN_USERNAME ?? "admin";
const password = process.env.FOSSANTIR_ADMIN_PASSWORD ?? "";
const dataset = "ri.foundry.main.dataset.orders";
const initialDisplay = {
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
};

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
						createRequest: { name: "Dialogs" },
						initialDisplay: { message: "seed", initialDisplay },
					},
				},
			)
		).json();
		const rid = created.pipeline.rid;
		const page = await context.newPage();
		const calls = [];
		await page.route("**/*", (route) =>
			new URL(route.request().url()).hostname === "localhost"
				? route.continue()
				: route.abort(),
		);
		page.on("response", async (response) => {
			const url = response.url();
			if (response.request().method() !== "POST") return;
			if (!/\/(deployment|pipeline-export)\/|\/settings$/.test(url)) return;
			calls.push({
				path: new URL(url).pathname.replace(/ri\.eddie[^/]*|[0-9a-f-]{36}/g, "_"),
				status: response.status(),
				body: await response.json().catch(() => null),
			});
		});
		const open = async () => {
			await page.goto(`${base}/workspace/builder/${rid}`);
			await page.getByText("orders", { exact: true }).first().waitFor();
			await page.waitForTimeout(3000);
		};
		const menu = async (item) => {
			await page.getByRole("button", { name: "Settings" }).first().click();
			await page.getByText(item).first().click();
			await page.waitForTimeout(1500);
		};

		await open();
		await page.getByText("orders", { exact: true }).first().click({ force: true });
		await page.getByRole("button", { name: "Add pipeline output" }).first().click();
		await page.getByText("Back to outputs").first().waitFor();
		await page.getByText("Back to outputs").first().click();

		await page.getByRole("button", { name: "Deploy pipeline" }).first().click();
		await page.getByText("Deploy this pipeline").first().waitFor();
		await page.getByText("Compute profile").first().waitFor();
		const save = page.getByRole("button", { name: /Save and deploy/ }).first();
		await page.waitForFunction(
			(el) => el.getAttribute("aria-disabled") !== "true",
			await save.elementHandle(),
		);
		await save.click();
		await page.waitForTimeout(4000);
		const deploy = calls.find((call) => call.path.endsWith("/deploy-v2"));
		assert.ok(deploy, "deploy-v2 was called");
		assert.equal(deploy.status, 200);
		assert.equal(deploy.body.result.type, "succeeded");
		assert.ok(
			calls.some(
				(call) =>
					call.path.endsWith("/check-deployable") &&
					call.body.type === "deployable",
			),
		);
		const statuses = await (
			await context.request.post(
				`${base}/eddie/api/deployment/${rid}/sandboxes/${created.initialSandbox.id}/version/${deploy.body.versionId}/targets/status`,
				{ headers: { origin: base }, data: {} },
			)
		).json();
		const deployed = Object.values(statuses.statuses);
		assert.equal(deployed.length, 1);
		assert.equal(deployed[0].dataset.type, "deployed");

		await menu("Export code");
		await page.getByText("Export pipeline code").first().waitFor();
		await page.getByText("Target repository").first().waitFor();
		await page.keyboard.press("Escape");
		await page.waitForTimeout(500);

		await menu("Marketplace validation");
		await page.getByText("Marketplace validation settings").first().waitFor();
		await page.getByText("Enabled", { exact: true }).first().click();
		await page.getByText("Target environment").first().waitFor();
		await page.waitForTimeout(1000);
		const saved = calls.filter((call) => call.path.endsWith("/settings"));
		assert.equal(saved.length, 1);
		assert.equal(saved[0].status, 200);

		await open();
		await menu("Marketplace validation");
		await page.getByText("Target environment").first().waitFor();
		console.log("dialogs: ok");
	} finally {
		await browser.close();
	}
})();
