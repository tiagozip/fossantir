import { strict as assert } from "node:assert";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
	const page = await browser.newPage({
		viewport: { width: 1440, height: 1000 },
	});
	page.setDefaultTimeout(10000);
	const errors: string[] = [];
	const failed: string[] = [];
	await page.route("**/*", (route) =>
		new URL(route.request().url()).origin === "http://localhost:5400"
			? route.continue()
			: route.abort(),
	);
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (
			message.type() === "error" &&
			!message.text().startsWith("Permissions policy violation: unload") &&
			!message.text().startsWith("Failed to load resource:")
		)
			errors.push(message.text());
	});
	page.on("response", (response) => {
		if (response.status() >= 400) failed.push(response.url());
	});
	await page.goto("http://localhost:5400/workspace/vertex");
	await page.getByText("Welcome to Vertex", { exact: true }).waitFor();
	await page.getByText("Favorites", { exact: true }).click();
	await page.getByText("No favorites", { exact: true }).waitFor();
	await page.getByText("Your graphs", { exact: true }).click();
	await page.getByText("You don't own any graphs", { exact: true }).waitFor();
	await page.getByText("Recents", { exact: true }).click();
	await page.getByText("No recents", { exact: true }).waitFor();
	await page.screenshot({ path: "/tmp/vertex-home.png" });
	console.log("home and quick-access tabs rendered");
	await page
		.getByRole("button", { name: "New exploration", exact: true })
		.click();
	for (const [name, count] of [
		["Customer", 15],
		["Airport", 6],
	] as const) {
		await page.getByRole("button", { name: "Add object", exact: true }).click();
		await page.getByText(name, { exact: true }).click();
		await page
			.getByRole("button", { name: `Add all (${count})`, exact: true })
			.click();
		await page
			.getByText(`Click anywhere to add ${count} new objects`, { exact: true })
			.waitFor();
		await page.waitForTimeout(400);
		await page.mouse.click(850, 450);
		await page
			.locator('[class*="clickable-layer-row"]')
			.filter({ has: page.getByText(name, { exact: true }) })
			.waitFor();
	}
	for (const name of ["Customer", "Airport", "Order"]) {
		const row = page
			.locator('[class*="clickable-layer-row"]')
			.filter({ has: page.getByText(name, { exact: true }) });
		await row.locator('[class*="style-summary"]').click();
		await page
			.getByRole("button", { name: "Search Around", exact: true })
			.first()
			.click();
		await page.getByText("All linked objects", { exact: true }).click();
		await page.waitForTimeout(1200);
	}
	const text = await page.locator("body").innerText();
	for (const [name, count] of [
		["Customer", 15],
		["Order", 24],
		["Product", 12],
		["Airport", 6],
		["Flight", 3],
	] as const)
		assert.ok(
			text.includes(`${name}\n${count} nodes`),
			`${name} nodes missing`,
		);
	for (const [name, count] of [
		["Customer ↔ Order", 24],
		["Order ↔ Product", 24],
		["Airport ↔ Flight", 3],
	] as const)
		assert.ok(
			text.includes(`${name} nodes\n${count} edges`),
			`${name} edges missing`,
		);
	await page.mouse.click(700, 900);
	await page.screenshot({ path: "/tmp/vertex-demo-graph.png" });
	assert.deepEqual(errors, []);
	assert.deepEqual(
		failed.filter(
			(url) =>
				!url.endsWith(
					"/76dbec04e4c245c89f50c6a02bb468b67be4de95dfaeb71cb43b36c03c9dce25.js",
				),
		),
		[],
	);
	console.log(
		JSON.stringify({
			failed,
			errors,
			screenshots: ["/tmp/vertex-home.png", "/tmp/vertex-demo-graph.png"],
		}),
	);
	console.log(
		"demo customers, orders, products, airports and flights rendered with linked objects",
	);
} finally {
	await browser.close();
}
