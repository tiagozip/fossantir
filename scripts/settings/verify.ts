import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
	const context = await browser.newContext();
	await context.route("**/*", (route) =>
		new URL(route.request().url()).hostname === "localhost"
			? route.continue()
			: route.abort(),
	);
	await context.request.get("http://localhost:6286/multipass/api/me");
	for (const name of (
		process.env.SETTINGS_PAGES ??
		"profile,account,authentication,authorized-applications,notifications,tokens,groups,markings,organizations,tags,users,debug"
	).split(",")) {
		const page = await context.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text());
		});
		await page.goto(`http://localhost:6286/workspace/settings/${name}`);
		await page.waitForTimeout(1800);
		if (name === "notifications") {
			const checkbox = page.getByRole("checkbox").first();
			const initial = await checkbox.isChecked();
			const save = page.waitForResponse(
				(response) =>
					response.url().endsWith("/notifications/api/settings") &&
					response.request().method() === "POST",
			);
			await checkbox.focus();
			await checkbox.press("Space");
			assert.equal((await save).status(), 200);
			await page.reload();
			await checkbox.waitFor();
			assert.equal(await checkbox.isChecked(), !initial);
			const restore = page.waitForResponse(
				(response) =>
					response.url().endsWith("/notifications/api/settings") &&
					response.request().method() === "POST",
			);
			await checkbox.focus();
			await checkbox.press("Space");
			assert.equal((await restore).status(), 200);
			await page.getByText("Updates and news", { exact: true }).click();
			await page.waitForTimeout(1000);
		}
		console.log(
			JSON.stringify({
				name,
				errors,
				text: (await page.locator("body").innerText()).slice(-2000),
			}),
		);
		assert.deepEqual(errors, []);
		await page.close();
	}
} finally {
	await browser.close();
}
