import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("an older clipboard failure does not report an error after a newer copy", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const gotham = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
	const card = (id: string, title: string) => ({ id, title, type: "case", pk: id, stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] });
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(blueprint + gotham, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/boards/one") return Response.json({ id: "one", name: "Cases", cards: [card("first", "First case"), card("second", "Second case")] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			let writes = 0;
			const state = window as unknown as { rejectCopy: () => void; copied: string };
			Object.defineProperty(navigator, "clipboard", { value: { writeText: async (value: string) => {
				if (++writes === 1) return new Promise<void>((_, reject) => { state.rejectCopy = () => reject(new Error("failed")); });
				state.copied = value;
			} } });
		});
		await page.goto(`http://localhost:${server.port}/?board=one`);
		await page.getByRole("button", { name: /First case/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy title" }).click();
		await page.getByRole("button", { name: /Second case/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy title" }).click();
		expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe("Second case");
		await page.evaluate(() => (window as unknown as { rejectCopy: () => void }).rejectCopy());
		await page.waitForTimeout(500);
		expect(await page.getByText("Could not copy to the clipboard", { exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120_000);
