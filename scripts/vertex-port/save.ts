import { strict as assert } from "node:assert";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
	const errors: string[] = [];
	const knownErrors = new Set<string>();
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() !== "error") return;
		const text = message.text();
		if (text.startsWith("Permissions policy violation: unload")) {
			knownErrors.add(text);
			return;
		}
		errors.push(text);
	});
	await page.route("**/*", (route) => new URL(route.request().url()).origin === "http://localhost:5624" ? route.continue() : route.abort());
	await page.goto("http://localhost:5624/workspace/vertex");
	await page.getByText("Welcome to Vertex", { exact: true }).waitFor();
	await page.getByText("Favorites", { exact: true }).click();
	await page.getByText("No favorites", { exact: true }).waitFor();
	await page.getByText("Your graphs", { exact: true }).click();
	await page.getByRole("button", { name: "New exploration", exact: true }).click();
	await page.getByRole("button", { name: "Add object", exact: true }).click();
	await page.getByText("Customer", { exact: true }).click();
	await page.getByRole("button", { name: "Add all (15)", exact: true }).click();
	await page.getByText("Click anywhere to add 15 new objects", { exact: true }).waitFor();
	await page.waitForTimeout(600);
	await page.mouse.click(850, 450);
	await page.getByText("15 nodes, colored by object type", { exact: true }).waitFor();
	await page.getByRole("button", { name: "Save as…", exact: true }).click();
	await page.getByPlaceholder("Enter a name…").fill(`Vertex port ${Date.now()}`);
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await page.waitForURL(/\/graph\/ri\.opus\.main\.graph\./);
	const url = page.url();
	await page.reload();
	await page.getByText("15 nodes, colored by object type", { exact: true }).waitFor();
	await page.screenshot({ path: "/tmp/vertex-port-reopened.png" });
	assert.deepEqual(errors, []);
	console.log(JSON.stringify({ url, errors, knownErrors: [...knownErrors], reopenedNodes: 15 }));
} finally {
	await browser.close();
}
