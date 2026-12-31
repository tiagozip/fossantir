import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const ROOT = join(import.meta.dir, "../..");

test("shared object search supports combobox keyboard selection", async () => {
	const build = await Bun.build({ entrypoints: [join(ROOT, "server/test/fixtures/object-search-keyboard.tsx")], target: "browser" });
	expect(build.success).toBe(true);
	const script = build.outputs.find((output) => output.path.endsWith(".js"));
	const css = readFileSync(join(ROOT, "node_modules/@blueprintjs/core/lib/css/blueprint.css"));
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const url = new URL(request.url);
			if (url.pathname === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (url.pathname === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (url.pathname === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "people", displayName: "Person", primaryKey: "id", properties: {} }] });
			if (url.pathname === "/api/v2/ontologies/fossantir/objects/people") return Response.json({ data: [{ __apiName: "people", __primaryKey: "alpha", name: "Alpha" }, { __apiName: "people", __primaryKey: "beta", name: "Alpine" }] });
			return new Response('<!doctype html><html><head><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/`);
		const input = page.getByRole("combobox", { name: "Find object" });
		await input.fill("a");
		await input.fill("al");
		const alpha = page.getByRole("option", { name: /Alpha/ });
		const beta = page.getByRole("option", { name: /Alpine/ });
		await alpha.waitFor();
		expect(await alpha.getAttribute("aria-selected")).toBe("true");
		expect(await input.getAttribute("aria-activedescendant")).toBe(await alpha.getAttribute("id"));
		await input.press("ArrowDown");
		expect(await beta.getAttribute("aria-selected")).toBe("true");
		expect(await input.evaluate((el) => document.activeElement === el)).toBe(true);
		await input.press("Enter");
		expect(await page.getByLabel("Picked object").textContent()).toBe("beta");
		expect(await input.inputValue()).toBe("");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
