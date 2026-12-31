import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("history entries show which user made the change, as the service definition documents", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "u1", username: "jsmith", displayName: "John Smith", email: "jsmith@example.com", initials: "JS", isAdmin: false } });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:1"]').waitFor();
		await page.locator('[data-node="City:1"]').focus();
		await page.keyboard.press("Control+a");
		await page.keyboard.press("Delete");
		await page.getByRole("button", { name: "History", exact: true }).click();
		await page.getByText("Removed 1 item", { exact: true }).waitFor();
		expect(await page.locator(".gg-log li time").first().textContent()).toContain("John Smith,");
	} finally {
		await browser.close();
	}
});
