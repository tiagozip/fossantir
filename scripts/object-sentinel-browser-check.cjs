const { chromium } = require("/srv/fossantir/har/shim-swarm/tools/node_modules/playwright");
const { capToken } = require("./cap-token.cjs");

const baseURL = process.env.BASE_URL ?? "http://localhost:6262";
const username = process.env.USERNAME ?? "admin";
const password = process.env.PASSWORD ?? "passw0rd1";

const run = async () => {
	const browser = await chromium.launch();
	const page = await browser.newPage();

	const consoleErrors = [];
	page.on("console", (msg) => {
		if (msg.type() === "error") consoleErrors.push(msg.text());
	});

	const pageErrors = [];
	page.on("pageerror", (err) => {
		pageErrors.push(String(err));
	});

	const failedRequests = [];
	page.on("requestfailed", (req) => {
		failedRequests.push({ url: req.url(), failure: req.failure()?.errorText });
	});

	const origin = baseURL;
	const login = await fetch(`${baseURL}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ capToken: await capToken(baseURL), username, password }),
	});
	if (!login.ok) {
		throw new Error(`login failed: ${login.status} ${await login.text()}`);
	}

	await page.goto(`${baseURL}/workspace/object-monitoring`, { waitUntil: "networkidle" });
	await page.waitForTimeout(1500);

	console.log(JSON.stringify({ consoleErrors, pageErrors, failedRequests }, null, 2));
	await browser.close();
};

run().catch((err) => {
	console.error(err);
	process.exit(1);
});
