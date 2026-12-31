const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { capToken } = require("../cap-token.cjs");

const base = process.env.BASE ?? "http://localhost:5173";
const username = process.env.FOSSANTIR_ADMIN_USERNAME ?? "admin";
const password = process.env.FOSSANTIR_ADMIN_PASSWORD ?? "";

(async () => {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
		const login = await context.request.post(`${base}/login/password`, {
			headers: { origin: base },
			data: { capToken: await capToken(base), username, password },
		});
		assert.equal(login.status(), 200);
		const created = await (
			await context.request.post(`${base}/workflow-builder/api/workflow`, {
				headers: { origin: base },
				data: { name: "Verify workflow" },
			})
		).json();
		const rid = created.workflowMetadata.rid;
		const page = await context.newPage();
		await page.route("**/*", (route) =>
			new URL(route.request().url()).hostname === "localhost" ? route.continue() : route.abort(),
		);
		const seen = [];
		page.on("response", async (response) => {
			const url = response.url();
			if (/graphql|retention|workflow\/checks/.test(url))
				seen.push({
					url,
					status: response.status(),
					body: await response.text().catch(() => ""),
					post: response.request().postData() ?? "",
				});
		});
		await page.goto(`${base}/workspace/workflow-edit/${rid}/sandbox/main`);
		await page.waitForTimeout(8000);
		if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
		const protection = seen.find((item) => item.post.includes("ResourceMainBranchProtectionQuery") || item.post.includes("53825ee20e17bb54"));
		assert.ok(protection, JSON.stringify(seen.map((item) => [item.url, item.post.slice(0, 200)])));
		assert.equal(protection.status, 200);
		const direct = await context.request.post(`${base}/graphql-gateway/api/bulk`, {
			headers: { origin: base },
			data: JSON.parse(protection.post),
		});
		const text = await direct.text();
		assert.ok(text.includes("isProtected"), text.slice(0, 500));
		assert.ok(!text.includes("PersistedQueryNotFound"), text.slice(0, 500));
		const retention = await (
			await context.request.post(
				`${base}/foundry-telemetry-service/api/execution-history-query/logs/retention/execution/load`,
				{ headers: { origin: base }, data: { traceOwningRid: rid } },
			)
		).json();
		assert.ok(retention.traceLogRetentionMetadata.currentLogRetentionDuration > 0);
		console.log("workflow verify: ok");
	} finally {
		await browser.close();
	}
})();
