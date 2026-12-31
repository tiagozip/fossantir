const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
const { capToken } = require("../cap-token.cjs");

const [base, username, password, firstName, secondName] = process.argv.slice(2);

const run = async () => {
	const origin = new URL(base).origin;
	const login = await fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ capToken: await capToken(origin), username, password }),
	});
	assert.equal(login.status, 200);
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({
			viewport: { width: 390, height: 844 },
		});
		await context.addCookies(
			login.headers.getSetCookie().map((cookie) => {
				const pair = cookie.split(";")[0];
				return {
					name: pair.slice(0, pair.indexOf("=")),
					value: pair.slice(pair.indexOf("=") + 1),
					url: origin,
				};
			}),
		);
		const page = await context.newPage();
		const errors = [];
		const failed = [];
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text());
		});
		page.on("response", (response) => {
			if (response.status() >= 400)
				failed.push(`${response.status()} ${response.url()}`);
		});
		const responsePromise = page.waitForResponse((response) =>
			response.url().includes("/compass/api/search?"),
		);
		await page.goto(`${origin}/workspace/m`);
		const response = await responsePromise;
		assert.equal(response.status(), 200);
		assert.deepEqual(response.request().postDataJSON(), {
			filter: {
				and: [
					{ type: "workshop.main.module" },
					{ trashStatus: "NOT_TRASHED" },
				],
			},
		});
		const hits = await response.json();
		for (const name of [firstName, secondName]) {
			const hit = hits.find((hit) => hit.result.name === name);
			assert.ok(hit, `Search must return ${name}`);
			const row = page.getByRole("link", { name, exact: true });
			await row.waitFor();
			assert.equal(
				await row.getAttribute("href"),
				`app/${encodeURIComponent(hit.result.rid)}`,
			);
		}
		const search = page.getByPlaceholder("Search applications");
		await search.fill(firstName.toUpperCase());
		assert.equal(await page.getByRole("link").count(), 1);
		assert.ok(await page.getByRole("link", { name: firstName }).isVisible());
		await search.fill("no-such-mobile-app-91827");
		await page.getByText("No matching applications", { exact: true }).waitFor();
		assert.equal(await page.getByRole("link").count(), 0);
		await search.clear();
		await page.getByRole("link", { name: secondName, exact: true }).waitFor();
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth > window.innerWidth,
		);
		assert.equal(overflow, false);
		assert.deepEqual(errors, []);
		assert.deepEqual(failed, []);
		console.log(
			JSON.stringify({
				text: await page.locator("body").innerText(),
				searchResults: hits.map((hit) => ({
					rid: hit.result.rid,
					name: hit.result.name,
				})),
				filter: "case-insensitive, no-match, clear",
				viewport: "390x844",
				errors,
				failed,
			}),
		);
	} finally {
		await browser.close();
	}
};

run().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
