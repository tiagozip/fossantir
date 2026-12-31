import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("browser back from an opened graph clears it so Save creates a new graph", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const writes: string[] = [];
		const row = { id: "g1", title: "Saved graph", nodes: [], edges: [], notes: [] };
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			const method = route.request().method();
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/v1/graphs" && method === "POST") {
				writes.push("POST");
				return route.fulfill({ json: { ...row, id: "g2", title: "Untitled graph" } });
			}
			if (path === "/gotham/api/v1/graphs/g1" && method === "PUT") {
				writes.push("PUT g1");
				return route.fulfill({ json: row });
			}
			if (path === "/gotham/api/v1/graphs/g1") return route.fulfill({ json: row });
			if (path === "/gotham/api/v1/graphs") return route.fulfill({ json: { data: [row] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.getByRole("button", { name: "Graphs", exact: true }).waitFor();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/graph?graph=g1");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		await page.locator(".bp6-menu-item.bp6-active").waitFor();
		expect(await page.locator(".bp6-editable-text-content").first().innerText()).toBe("Saved graph");
		await page.evaluate(() => history.back());
		await page.locator(".bp6-menu-item.bp6-active").waitFor({ state: "detached" });
		expect(await page.locator(".bp6-editable-text-content").first().innerText()).toBe("Untitled graph");
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await page.waitForFunction(() => new URL(location.href).searchParams.get("graph") === "g2", undefined, { timeout: 120_000 });
		expect(writes).toEqual(["POST"]);
		expect(new URL(page.url()).searchParams.get("graph")).toBe("g2");
	} finally {
		await browser.close();
	}
}, 600_000);
