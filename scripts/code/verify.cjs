const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const errors = [];
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text());
		});
		await page.goto("http://localhost:5523/workspace/code");
		await page
			.getByRole("button", { name: "New repository", exact: true })
			.click();
		await page.getByText("Empty repository", { exact: true }).click();
		await page.getByText("Demo Project", { exact: true }).waitFor();
		await page.locator("input").fill(`repository-check-${Date.now()}`);
		await page
			.getByRole("button", { name: "Initialize repository", exact: true })
			.click();
		await page.getByText("Create an empty file", { exact: true }).click();
		const repositoryRid = /\/repos\/([^/]+)/.exec(page.url())[1];
		await page.getByPlaceholder("New name", { exact: true }).fill("hello.txt");
		await page.getByRole("button", { name: "Create", exact: true }).click();
		const content = "hello from the repository editor\n";
		const saved = page.waitForResponse(
			(response) =>
				response.url().includes("/paths/files/hello.txt") &&
				response.request().postData() === content,
		);
		await page
			.getByRole("textbox", { name: "Editor content", exact: true })
			.fill(content);
		await saved;
		await page.getByRole("button", { name: "Commit", exact: true }).click();
		await page.getByText("1 selected changes", { exact: true }).waitFor();
		await page
			.getByRole("textbox", { name: "Input a commit message…" })
			.pressSequentially("add hello file", { delay: 60 });
		const pushed = page.waitForResponse(
			(response) =>
				response.url().endsWith("/push") &&
				response.request().method() === "POST",
		);
		await page
			.getByRole("button", { name: "Commit", exact: true })
			.last()
			.click();
		assert.equal((await (await pushed).json()).result, "OK");
		await page
			.getByText("There are no uncommitted changes.", { exact: false })
			.waitFor();
		const published = await (
			await page.request.get(
				`http://localhost:5523/stemma/api/repos/${repositoryRid}/paths/contents/hello.txt`,
			)
		).json();
		assert.equal(
			Buffer.from(published.fileContents, "base64").toString(),
			content,
		);
		await page.reload();
		await page
			.getByRole("textbox", { name: "Editor content", exact: true })
			.waitFor();
		assert.match(
			(await page.locator(".view-lines").innerText()).replaceAll("\u00a0", " "),
			/hello from the repository editor/,
		);
		assert.ok(!page.url().includes("code-templates"));
		const unexpected = errors.filter(
			(error) =>
				!error.includes("comments/ws/subscriptions") &&
				!error.includes("501 (Not Implemented)") &&
				!error.includes("Error creating workspace for repository") &&
				!error.includes(
					"Failed to create CodeAssistWorkspace after multiple retries",
				),
		);
		assert.deepEqual(unexpected, []);
		console.log(
			JSON.stringify({
				repositoryRid,
				created: true,
				edited: true,
				committed: true,
				reopened: true,
				existingErrors: [...new Set(errors)],
			}),
		);
	} finally {
		await browser.close();
	}
})().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
