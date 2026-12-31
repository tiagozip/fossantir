import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([1165, 320])("successful Dossier Retry preserves keyboard location at %ipx", async (width) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(path).text()))).join("\n");
	const browser = await chromium.launch();
	const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
	try {
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		page.setDefaultTimeout(10_000);
		let reads = 0;
		await page.route("http://dossier.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><button type="button">Outside Dossier</button><div id="root" style="height:90vh"></div><script type="module" src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path !== "/gotham/api/v1/dossiers/report") return route.fulfill({ json: { data: [] } });
			const attempt = ++reads;
			if (attempt % 2 === 1) return route.fulfill({ status: 503, json: {} });
			await gates[attempt / 2 - 1]?.promise;
			return route.fulfill({ json: { id: "report", title: "Recovered report", content: [{ type: "p", spans: [{ text: "Recovered content" }] }], objects: [] } });
		});
		for (const [index, gate] of gates.entries()) {
			await page.goto("http://dossier.test/workspace/dossier?dossier=report");
			const retry = page.getByRole("button", { name: "Retry", exact: true });
			await retry.press("Enter");
			await page.getByRole("status", { name: "Loading dossier", exact: true }).waitFor();
			const outside = page.getByRole("button", { name: "Outside Dossier" });
			if (index === 1) await outside.focus();
			gate.resolve();
			const editor = page.getByLabel("Dossier text", { exact: true });
			await editor.getByText("Recovered content", { exact: true }).waitFor();
			expect(await (index === 0 ? editor : outside).evaluate((element) => element === document.activeElement)).toBe(true);
			expect(new URL(page.url()).searchParams.get("dossier")).toBe("report");
		}
		expect(reads).toBe(4);
	} finally {
		for (const gate of gates) gate.resolve();
		await browser.close();
	}
});
