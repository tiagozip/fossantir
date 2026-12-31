const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { capToken } = require("../cap-token.cjs");

const base = process.env.BASE ?? "http://localhost:5173";
const username = process.env.FOSSANTIR_ADMIN_USERNAME ?? "admin";
const password = process.env.FOSSANTIR_ADMIN_PASSWORD ?? "admin";

(async () => {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({
			viewport: { width: 1400, height: 900 },
		});
		const login = await context.request.post(`${base}/login/password`, {
			data: { capToken: await capToken(base), username, password },
			headers: { origin: base },
		});
		assert.equal(login.ok(), true);
		const page = await context.newPage();
		const errors = [];
		const missing = [];
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("response", (response) => {
			if (response.status() >= 400 && response.url().includes("/frontend/"))
				missing.push(response.url());
		});
		const open = async () => {
			await page.goto(`${base}/workspace/code-templates`, {
				waitUntil: "networkidle",
			});
			await page.locator("text=Functions >> visible=true").first().click();
		};

		await open();
		const card = page.locator("[class*=marketplace-product-card__]").first();
		await card.waitFor();
		const title = page.getByText("Flight tracker starter").first();
		await title.waitFor();
		await card.click();
		const dialog = page.locator(".bp6-dialog");
		await dialog.waitFor();
		await dialog.getByText("Flight tracker starter").first().waitFor();
		await dialog.getByText("Overview").first().waitFor();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached" });

		await page.locator("text=View details >> visible=true").first().click();
		await page.getByText("Example code snippet").waitFor();
		const snippet = page.locator("pre").first();
		await snippet.waitFor();
		const code = await snippet.innerText();
		assert.match(code, /from functions\.api import function/);
		assert.match(code, /def greet/);
		assert.ok((await snippet.locator("[class*=token]").count()) > 0);

		await page.locator("text=Python functions >> visible=true").first().click();
		await page.getByRole("button", { name: "Select" }).click();
		await page.getByRole("button", { name: "Browse" }).click();
		await page.getByText("Samples", { exact: true }).last().click();
		await page.getByRole("button", { name: "Save" }).last().click();
		await page.getByText("/Foundry/Home/Demo Project").waitFor();
		assert.match(await page.innerText("body"), /Location\s+Samples/);
		assert.deepEqual(missing, []);
		assert.deepEqual(errors, []);
		console.log("code templates ok");
	} finally {
		await browser.close();
	}
})();
