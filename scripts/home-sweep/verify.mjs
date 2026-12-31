import assert from "node:assert/strict";
const { chromium } = await import(
	process.env.PLAYWRIGHT_MODULE ?? "playwright"
);
const browser = await chromium.launch();
try {
	const context = await browser.newContext({
		viewport: { width: 1440, height: 1000 },
	});
	await context.route("**/*", (route) =>
		new URL(route.request().url()).hostname === "localhost"
			? route.continue()
			: route.abort(),
	);
	const page = await context.newPage();
	page.setDefaultTimeout(15000);
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	const project = `sweep ${Date.now()}`;
	await page.goto("http://localhost:5620/workspace/compass/home");
	await page.getByRole("button", { name: "New", exact: true }).click();
	await page.getByText("New project", { exact: true }).click();
	await page.locator('textarea[id="name"]').fill(project);
	await page
		.getByRole("button", { name: "Create project", exact: true })
		.click();
	await page.getByText("This project is empty", { exact: true }).waitFor();
	const projectUrl = page.url();
	console.log("created project", projectUrl);
	for (const name of ["sweep folder", "destination"]) {
		await page.getByRole("button", { name: "New", exact: true }).click();
		await page.getByRole("menuitem", { name: "Folder", exact: true }).click();
		await page.locator('[data-test-id="rename-row-input"]').fill(name);
		await page.locator('[data-test-id="rename-row-input"]').press("Enter");
		await page.locator(`[data-ete-resource-name="${name}"]`).waitFor();
	}
	await page
		.locator('[data-ete-resource-name="sweep folder"]')
		.click({ button: "right" });
	await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
	await page
		.locator('[data-test-id="rename-row-input"]')
		.fill("renamed folder");
	await page.locator('[data-test-id="rename-row-input"]').press("Enter");
	await page
		.locator('[data-ete-resource-name="renamed folder"]')
		.click({ button: "right" });
	await page.getByRole("menuitem", { name: "Move…", exact: true }).click();
	await page
		.locator(".bp6-dialog")
		.getByText("destination", { exact: true })
		.click();
	await page.getByRole("button", { name: "Move", exact: true }).click();
	await page
		.locator('[data-ete-resource-name="renamed folder"]')
		.waitFor({ state: "detached" });
	await page.locator('[data-ete-resource-name="destination"]').dblclick();
	await page.waitForURL((url) => url.href !== projectUrl);
	await page.reload();
	const destinationUrl = page.url();
	await page.locator('[data-ete-resource-name="renamed folder"]').waitFor();
	console.log("created, renamed, moved folder", destinationUrl);
	await page
		.locator('[data-ete-resource-name="renamed folder"]')
		.click({ button: "right" });
	await page
		.getByRole("menuitem", { name: "Move to trash…", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Move to trash", exact: true })
		.click();
	await page.getByText("Trash", { exact: true }).click();
	await page
		.locator('[data-ete-resource-name="renamed folder"]')
		.click({ button: "right" });
	await page.getByRole("menuitem", { name: "Restore", exact: true }).click();
	await page.getByText("Trash is empty", { exact: true }).waitFor();
	await page.goto(destinationUrl);
	await page.locator('[data-ete-resource-name="renamed folder"]').waitFor();
	console.log("trashed and restored folder");
	await page.getByText("Recent", { exact: true }).click();
	await page
		.locator(`a[role="menuitem"][href="${new URL(destinationUrl).pathname}"]`)
		.waitFor();
	console.log("recent shows visited folder");
	await page.keyboard.press("Escape");
	await page.goto("http://localhost:5620/workspace/compass/home");
	await page
		.getByRole("row")
		.filter({ hasText: `/Home/${project}` })
		.first()
		.waitFor();
	await page.getByText("Files", { exact: true }).first().click();
	await page
		.getByRole("row")
		.filter({ hasText: `/Home/${project}` })
		.first()
		.waitFor();
	console.log("home and Files list created resources");
	await page.getByRole("button", { name: "Apply", exact: true }).nth(1).click();
	await page.getByRole("button", { name: "Remove", exact: true }).waitFor();
	await page
		.getByRole("row")
		.filter({ hasText: "/destination" })
		.waitFor({ state: "detached" });
	await page
		.getByRole("row")
		.filter({ hasText: `/Home/${project}` })
		.waitFor();
	assert.equal(
		await page.getByRole("row").filter({ hasText: "renamed folder" }).count(),
		0,
	);
	console.log("Projects filters out folders");
	assert.deepEqual(errors, []);
	console.log("no console errors");
} finally {
	await browser.close();
}
