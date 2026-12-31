import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("editing a graph label is cancellable and persists only on the graph", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const css = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const city = { __apiName: "City", __primaryKey: "1", __title: "Boston" };
		const stored = { id: "example", title: "Cities", nodes: [{ type: "City", pk: "1", x: -260, y: -100 }] };
		let writes = 0;
		let graph = stored;
		await page.route("http://localhost:8907/**", (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: city });
			if (path.endsWith("/graphs/example")) {
				if (request.method() === "PUT") {
					writes++;
					graph = { ...stored, ...request.postDataJSON() };
				}
				return route.fulfill({ json: graph });
			}
			return route.fulfill({ json: { data: [] } });
		});
		const load = async () => {
			await page.goto("http://localhost:8907/workspace/graph?graph=example");
			await page.addStyleTag({ content: `${css}\n${own}` });
			await page.addScriptTag({ content: js });
		};
		await load();
		const node = page.locator("[data-node]");
		const label = page.getByRole("textbox", { name: "Object label" });
		const edit = async () => {
			await node.locator(".gg-tile").click({ button: "right" });
			await page.getByText("Edit label…", { exact: true }).click();
		};
		await node.locator(".gg-tile").click({ button: "right" });
		await page.getByText("Actions", { exact: true }).hover();
		await page.getByText("Send to map", { exact: true }).waitFor();
		expect(await page.getByText("Open in Dossier", { exact: true }).count()).toBe(1);
		await page.getByText("Actions", { exact: true }).click();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Escape");
		await edit();
		expect(await label.inputValue()).toBe("Boston");
		await label.fill("Ignored");
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(await node.textContent()).toBe("Boston");
		await edit();
		await label.fill("  Hub  ");
		await label.press("Enter");
		expect(await node.textContent()).toBe("Hub");
		const saved = page.waitForResponse((response) => response.url().endsWith("/graphs/example") && response.request().method() === "PUT");
		await page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await saved;
		expect(writes).toBe(1);
		expect(graph.nodes).toEqual([expect.objectContaining({ type: "City", pk: "1", label: "Hub" })]);
		await load();
		await node.getByText("Hub", { exact: true }).waitFor();
		await edit();
		await label.fill("");
		await label.press("Enter");
		expect(await node.textContent()).toBe("Boston");
		expect(city.__title).toBe("Boston");
	} finally {
		await browser.close();
	}
});
