import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import playwright from "playwright";
import { capToken } from "../../scripts/cap-token.cjs";

const { chromium } = playwright;
const origin = new URL(process.env.ORIGIN ?? "http://localhost:7409").origin;
const username = process.env.FOSSANTIR_ADMIN_USERNAME;
const password = process.env.FOSSANTIR_ADMIN_PASSWORD;
assert.ok(username && password, "set FOSSANTIR_ADMIN_USERNAME and FOSSANTIR_ADMIN_PASSWORD");

const browser = await chromium.launch();
try {
	const page = await browser.newPage();
	const login = await page.request.post(`${origin}/login/password`, {
		headers: { origin },
		data: { capToken: await capToken(origin), username, password },
	});
	assert.ok(login.ok(), `login failed: ${login.status()}`);

	const name = `Evals splash test ${randomUUID()}`;
	const created = await page.request.put(`${origin}/foundry-evals/api/evals/config/v2/create`, {
		headers: { origin },
		data: { name, evaluationSuite: {} },
	});
	assert.ok(created.ok(), `suite creation failed: ${created.status()}`);
	const { success } = await created.json();
	assert.ok(success?.rid, "suite creation returned no resource RID");

	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	page.on("response", (response) => {
		if (!response.ok() && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
	});

	await page.goto(`${origin}/workspace/evals`, { waitUntil: "load" });
	await page.getByRole("button", { name: "New evaluation suite" }).waitFor();
	await page.getByRole("heading", { name: "Explore reference examples" }).waitFor();
	await page.getByText("Supply chain starter", { exact: true }).waitFor();
	await page.getByText("Incident response starter", { exact: true }).waitFor();
	await page.getByText("Recents", { exact: true }).waitFor();
	await page.getByText(name, { exact: true }).waitFor();
	assert.deepEqual(errors, []);
	console.log(`AIP Evals rendered both reference examples and the stored suite ${success.rid} in Recents`);
} finally {
	await browser.close();
}
