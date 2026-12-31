import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = "http://localhost:5581";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors: string[] = [];
const existingErrors: string[] = [];
page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
page.on("console", (message) => {
	if (message.type() !== "error") return;
	const text = message.text();
	if (
		text.includes("Permissions policy violation: unload") ||
		text.includes("comments/ws/subscriptions")
	) {
		existingErrors.push(text);
		return;
	}
	errors.push(text);
});

try {
	const response = await page.request.put(
		`${base}/notepad/api/notepad/createCompassNotepad`,
		{
			data: {
				notepadName: "Object card verification",
				contents: JSON.stringify([
					{
						type: "paragraph",
						children: [{ text: "Initial template content", bold: true }],
					},
				]),
			},
		},
	);
	assert.equal(response.status(), 200);
	const { createdNotepadRid: rid } = await response.json();
	await page.goto(`${base}/workspace/notepad/view/${rid}`);
	await page.getByText("Initial template content", { exact: true }).waitFor();
	await page.getByRole("button", { name: "Widget", exact: true }).click();
	await page.getByText("Object Card", { exact: true }).click();
	await page.getByRole("button", { name: "Insert", exact: true }).click();
	await page.getByText("customers", { exact: true }).click();
	await page.locator('[title="Maya Okafor"]').click();
	const saved = page.waitForResponse(
		(response) =>
			response.url().endsWith(`/${rid}/applyDocumentUpdates`) &&
			response.status() === 200,
	);
	await page
		.getByRole("button", { name: "Select object", exact: true })
		.click();
	await saved;
	await page.getByText("Maya Okafor", { exact: true }).waitFor();
	await page.reload();
	await page.getByText("Initial template content", { exact: true }).waitFor();
	await page.getByText("Maya Okafor", { exact: true }).waitFor();
	await page.screenshot({ path: "/tmp/notepad-object-reopened.png" });
	console.log("customer card autosaved and reopened with initial content");

	const stored = await (
		await page.request.get(`${base}/notepad/api/notepad/${rid}`)
	).json();
	assert.ok(
		stored.contents.includes("ri.phonograph2-objects.main.object.customers.1"),
	);
	const copied = await (
		await page.request.post(`${base}/notepad/api/notepad/${rid}/copy`, {
			data: { notepadName: "Object card copy" },
		})
	).json();
	await page.goto(`${base}/workspace/notepad/view/${copied.createdNotepadRid}`);
	await page.getByText("Initial template content", { exact: true }).waitFor();
	await page.getByText("Maya Okafor", { exact: true }).waitFor();
	console.log(
		"copied document reopened with customer card and initial content",
	);

	const markdown = await (
		await page.request.put(
			`${base}/notepad/api/notepad/createCompassNotepadFromMarkdown`,
			{
				data: {
					notepadName: "Markdown verification",
					markdownContents: "Markdown initial content\nSecond paragraph",
				},
			},
		)
	).json();
	await page.goto(
		`${base}/workspace/notepad/view/${markdown.createdNotepadRid}`,
	);
	await page.getByText("Markdown initial content", { exact: true }).waitFor();
	await page.getByText("Second paragraph", { exact: true }).waitFor();
	await page.reload();
	await page.getByText("Markdown initial content", { exact: true }).waitFor();
	console.log("markdown initial contents opened and reopened");
	assert.deepEqual(
		await (
			await page.request.get(`${base}/compass/api/linked-items/${rid}`)
		).json(),
		[],
	);
	assert.deepEqual(
		await (
			await page.request.post(`${base}/foundry-search/api/check-features`, {
				data: { resource: { type: "rid", rid }, features: ["SEMANTIC_SEARCH"] },
			})
		).json(),
		{ result: [] },
	);
	assert.deepEqual(errors, []);
	console.log(
		`no new console errors; ${existingErrors.length} existing unload-policy and comments socket errors`,
	);
} finally {
	await browser.close();
}
