const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { capToken } = require("../cap-token.cjs");

(async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({
			viewport: { width: 1600, height: 1100 },
		});
		const errors = [];
		const failed = [];
		const results = [];
		page.on("pageerror", (error) => errors.push(error.stack));
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text());
		});
		page.on("response", (response) => {
			if (response.status() >= 400)
				failed.push(`${response.status()} ${response.url()}`);
		});
		page.on("websocket", (socket) => {
			if (!socket.url().includes("/execute-logic")) return;
			socket.on("framereceived", (frame) => {
				const message = JSON.parse(frame.payload.toString());
				if (message.type === "response") results.push(message.response.result);
			});
		});
		if (process.env.FOSSANTIR_ADMIN_PASSWORD) {
			const origin = `http://localhost:${process.env.PORT ?? 5584}`;
			const login = await page.request.post(
				`${origin}/login/password`,
				{
					headers: { origin },
					data: {
						capToken: await capToken(origin),
						username: process.env.FOSSANTIR_ADMIN_USERNAME ?? "admin",
						password: process.env.FOSSANTIR_ADMIN_PASSWORD,
					},
				},
			);
			assert.equal(login.status(), 200);
		}
		const name = `Order review ${Date.now()}`;
		await page.goto(`http://localhost:${process.env.PORT ?? 5584}/workspace/logic-app`);
		await page.getByRole("button", { name: "New logic", exact: true }).click();
		await page.getByPlaceholder("Enter a name…").fill(name);
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await page
			.getByRole("button", { name: "Add function inputs", exact: true })
			.click();
		await page.getByPlaceholder("Input name").fill("order");
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await page.getByRole("button", { name: /All blocks/ }).click();
		await page.getByText("Variable", { exact: true }).click();
		await page.locator("[contenteditable=true]").fill("Review ");
		await page.locator("[contenteditable=true]").press("/");
		await page.getByText("order", { exact: true }).click();
		await page.getByPlaceholder("No value set").fill("order 1");
		await page.getByPlaceholder("No value set").blur();
		await page.waitForTimeout(1000);
		const savedResponse = page.waitForResponse((response) =>
			response.url().endsWith("/push"),
		);
		await page.keyboard.press("Meta+s");
		const saved = await savedResponse;
		assert.equal(saved.status(), 200);
		const savedVersion = await saved.json();
		assert.ok(savedVersion.details.attribution.time);
		const latest = await (
			await page.request.get(saved.url().replace(/push$/, "latest"))
		).json();
		assert.equal(latest.version.id, savedVersion.newVersionId);
		assert.match(JSON.stringify(latest.logic), /Review /);
		assert.match(JSON.stringify(latest.logic), /reference/);
		await page.getByRole("button", { name: /^Preview run/ }).click();
		await page.getByText("Review order 1", { exact: true }).first().waitFor();
		assert.equal(
			results.at(-1).success.returnValue.literal.string.value,
			"Review order 1",
		);
		await page.reload();
		await page.waitForTimeout(2000);
		await page.getByRole("button", { name: "Expand all", exact: true }).click();
		await page
			.getByRole("button", { name: "Toggle Preview run", exact: true })
			.click();
		await page.locator("[contenteditable=true]").waitFor();
		assert.match(
			await page.locator("[contenteditable=true]").innerText(),
			/Review/,
		);
		await page.getByPlaceholder("No value set").fill("order 2");
		await page.getByPlaceholder("No value set").blur();
		await page.getByRole("button", { name: /^Preview run/ }).click();
		await page.getByText("Review order 2", { exact: true }).first().waitFor();
		assert.equal(
			results.at(-1).success.returnValue.literal.string.value,
			"Review order 2",
		);
		await page.screenshot({ path: "/tmp/logic-create-run.png" });
		await page.getByText("Runs", { exact: true }).first().click();
		await page.waitForTimeout(3000);
		const runsText = await page.locator("body").innerText();
		await page.screenshot({ path: "/tmp/logic-runs-owner.png" });
		assert.doesNotMatch(runsText, /Unknown User/);
		assert.doesNotMatch(runsText, /Unknown owning application/);
		await page.goto(`http://localhost:${process.env.PORT ?? 5584}/workspace/logic-app`);
		await page.getByText("All", { exact: true }).click();
		await page.getByText(name, { exact: true }).click();
		await page.getByRole("button", { name: "Expand all", exact: true }).click();
		await page.locator("[contenteditable=true]").waitFor();
		assert.match(
			await page.locator("[contenteditable=true]").innerText(),
			/Review/,
		);
		assert.deepEqual(failed, []);
		assert.deepEqual(errors, []);
		console.log(
			JSON.stringify({
				name,
				url: page.url(),
				results: results.map(
					(result) => result.success.returnValue.literal.string.value,
				),
				consoleErrors: errors.length,
				screenshot: "/tmp/logic-create-run.png",
			}),
		);
	} finally {
		await browser.close();
	}
})().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
