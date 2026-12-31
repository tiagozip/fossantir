const path = require("node:path");
const { capToken } = require("../cap-token.cjs");

const BASE = process.env.BASE || "http://localhost:5173";
const USER = process.env.USER_NAME || "admin";
const PW = process.env.PW || process.env.PASSWORD;
const TARGET = process.argv[2] || "Cube";

const playwrightPath =
	process.env.PLAYWRIGHT_PATH ||
	"/srv/fossantir/har/shim-swarm/tools/node_modules/playwright";

const run = async () => {
	if (!PW) throw new Error("set PW to the admin password");
	const { chromium } = require(playwrightPath);
	const browser = await chromium.launch();
	const ctx = await browser.newContext();
	await ctx.request.post(`${BASE}/login/password`, {
		headers: { origin: BASE, "content-type": "application/json" },
		data: { capToken: await capToken(BASE), username: USER, password: PW },
	});
	const page = await ctx.newPage();
	const fetches = [];
	const errs = [];
	page.on("request", (r) => {
		const u = r.url().replace(BASE, "");
		if (u.includes("/mio/api/") || u.includes("/dataproxy/"))
			fetches.push(`${r.method()} ${u}`);
	});
	page.on("pageerror", (e) => errs.push(String(e)));
	page.on("console", (m) => {
		if (
			m.type() === "error" &&
			/THREE|GLTF|parse|Failed to load|Unsupported|invalid-type/.test(m.text())
		)
			errs.push(m.text());
	});
	await page.goto(`${BASE}/workspace/vulcan`, {
		waitUntil: "networkidle",
		timeout: 60000,
	});
	await page.waitForTimeout(1500);
	await page.getByText("Add to scene", { exact: false }).first().click();
	await page.waitForTimeout(2000);
	const type = page.getByText("Cad_model", { exact: false }).first();
	if (await type.count()) {
		await type.click();
		await page.waitForTimeout(1500);
	}
	const row = page.getByText(TARGET, { exact: true }).first();
	if (await row.count()) {
		await row.click();
		await page.waitForTimeout(800);
	}
	for (const label of ["Open", "Add", "Confirm", "Load", "Done"]) {
		const b = page.getByRole("button", { name: label, exact: true }).first();
		if (await b.count()) {
			await b.click();
			break;
		}
	}
	await page.waitForTimeout(4500);
	const canvas = await page.locator("canvas").count();
	console.log(JSON.stringify({ target: TARGET, canvas, fetches, errors: [...new Set(errs)] }, null, 2));
	await browser.close();
	if (errs.length) process.exit(1);
};

run().catch((e) => {
	console.error(e);
	process.exit(1);
});
