const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
const { capToken } = require("../cap-token.cjs");

const [base, username, password] = process.argv.slice(2);

const run = async () => {
	const origin = new URL(base).origin;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const login = await page.request.post(`${origin}/login/password`, {
			headers: { origin },
			data: { capToken: await capToken(origin), username, password },
		});
		assert.ok(login.ok(), `login returned ${login.status()}`);
		const name = `Field Metrics Widgets ${randomUUID()}`;
		const created = await page.request.post(`${origin}/widget-registry/api/widget-sets`, {
			headers: { origin },
			data: { name, parentRid: "ri.compass.main.folder.proj-demo" },
		});
		assert.ok(created.ok(), `widget set creation returned ${created.status()}`);
		const { rid } = await created.json();
		assert.match(rid, /^ri\.widget-registry\.main\.widget-set\./);

		const errors = [];
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text());
		});
		page.on("response", (response) => {
			if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
		});
		const [splash] = await Promise.all([
			page.waitForResponse((response) => {
				if (new URL(response.url()).pathname !== "/graphql-gateway/api/bulk") return false;
				return response.request().postDataJSON()?.requests?.some((request) => request.name === "SplashTableQuery");
			}),
			page.goto(`${origin}/workspace/custom-widgets`),
		]);
		assert.ok(splash.ok());
		const row = page.getByRole("row").filter({ hasText: name });
		await row.waitFor({ state: "visible" });
		assert.equal(await row.getAttribute("href"), `/workspace/custom-widgets/widget-set/${rid}`);
		const cells = await row.getByRole("cell").allTextContents();
		assert.match(cells[0], /\/Home\/Demo Project/);
		assert.deepEqual(errors, []);
		console.log(JSON.stringify({ rid, cells }));
	} finally {
		await browser.close();
	}
};

run().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
