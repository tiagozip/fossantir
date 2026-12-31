import { strict as assert } from "node:assert";
import { chromium } from "playwright";

const origin = process.env.ORIGIN ?? "http://localhost:5173";
const cookie = process.env.COOKIE;
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
	const errors: string[] = [];
	const responses: Record<string, unknown> = {};
	await page.route("**/*", (route) =>
		new URL(route.request().url()).origin === origin
			? route.continue()
			: route.abort(),
	);
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	page.on("response", async (response) => {
		if (/ontology\/v2\/load|organization\/getSettings|\/summary/.test(response.url()))
			responses[new URL(response.url()).pathname] = await response.json().catch(() => null);
	});
	if (cookie)
		await page.context().addCookies([{ name: cookie.split("=")[0], value: cookie.slice(cookie.indexOf("=") + 1), url: origin }]);
	await page.goto(`${origin}/workspace/ontology`);
	await page.waitForTimeout(7000);
	await page.reload();
	await page.waitForTimeout(7000);
	errors.length = 0;
	await page.reload();
	await page.waitForTimeout(7000);
	if (process.argv[2] !== "before") {
		assert.deepEqual(errors, []);
		assert.ok((await page.locator("body").innerText()).includes("Object types"));
		assert.ok(!(await page.locator("body").innerText()).includes("Create your first object type"));
	}
	console.log(JSON.stringify({ body: await page.locator("body").innerText(), errors, responses }, null, 2));
	await page.screenshot({ path: `/tmp/ontology-verify-${process.argv[2] ?? "after"}.png` });
} finally {
	await browser.close();
}
