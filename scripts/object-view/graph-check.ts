import { chromium } from "playwright";

const browser = await chromium.launch();
try {
	const page = await browser.newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	await page.route("**/*", (route) =>
		new URL(route.request().url()).origin === "http://localhost:5477"
			? route.continue()
			: route.abort(),
	);

	await page.goto("http://localhost:5477/workspace/object-view/ri.phonograph2-objects.main.object.customers.1");
	await page.getByText("Maya Okafor", { exact: true }).waitFor();
	await page.getByText("Linked objects", { exact: true }).waitFor();
	await page.getByText("page_view", { exact: true }).waitFor();
	console.log(JSON.stringify({ text: await page.locator("body").innerText(), errors }, null, 2));
} finally {
	await browser.close();
}
