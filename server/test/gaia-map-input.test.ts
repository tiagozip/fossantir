import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("a new map input supersedes a previous drop without consuming another request", async () => {
	const build = await Bun.build({
		entrypoints: ["map-input-fixture"],
		target: "browser",
		define: { "process.env.NODE_ENV": '"production"' },
		plugins: [{ name: "fixture", setup(builder) {
			builder.onResolve({ filter: /^map-input-fixture$/ }, () => ({ path: "entry", namespace: "fixture" }));
			builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ loader: "tsx", resolveDir: root, contents: `
				import React from "react";
				import { createRoot } from "react-dom/client";
				import { consumeMapInput, useMapInput } from "./web/gotham/gaia-map-input";
				function Probe() {
					const { input, drop } = useMapInput();
					return <><output>{input?.source}:{input?.refs[0].pk}</output><button onClick={() => drop([{ type: "cities", pk: "Madrid" }])}>Drop</button><button onClick={() => consumeMapInput(input)}>Consume</button></>;
				}
				createRoot(document.getElementById("root")).render(<Probe />);
			` }));
		} }],
	});
	expect(build.success).toBe(true);
	const script = await build.outputs[0].text();
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext();
		const page = await context.newPage();
		await context.route("http://localhost/**", route => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
		await page.goto("http://localhost/?object=cities/Paris");
		await page.addScriptTag({ content: script });
		await page.getByText("link:Paris").waitFor();
		await page.getByText("Drop", { exact: true }).click();
		await page.getByText("drop:Madrid").waitFor();
		await page.evaluate(() => {
			localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "cities", pk: "Vienna" }]));
			history.pushState(null, "", "/");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByText("workspace:Vienna").waitFor();
		const newer = JSON.stringify([{ type: "cities", pk: "Lyon" }]);
		await page.evaluate(value => localStorage.setItem("gotham.workspace", value), newer);
		await page.getByText("Consume").click();
		expect(await page.evaluate(() => localStorage.getItem("gotham.workspace"))).toBe(newer);
		await page.getByText("Drop", { exact: true }).click();
		await page.getByText("drop:Madrid").waitFor();
		const sender = await context.newPage();
		await sender.goto("http://localhost/sender");
		await sender.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "cities", pk: "Oslo" }])));
		await page.getByText("workspace:Oslo").waitFor();
		await page.getByText("Consume").click();
		expect(await sender.evaluate(() => localStorage.getItem("gotham.workspace"))).toBeNull();
	} finally {
		await browser.close();
	}
}, 240_000);
